// Uploads into a shared folder through its landing link. A share whose owner set
// uploadAccess lets recipients add files to the shared folder (or a folder inside
// it): anyone holding the link, or signed-in users only. Bytes still go straight
// to the bucket through the drive's own presigned upload sessions; this module
// only gates each step on the share and scopes it to the shared folder.
//
// Uploads land in the share owner's workspace and count against its quota. The
// owner's editor access is checked on every step, so a share outlives its owner's
// write access only as a read-only link. A name conflict always renames: an
// upload never replaces or removes anything already in the folder.

import { DirType } from '@shared/constants'
import type { CompleteObjectUploadInput, PresignObjectUploadPartsInput } from '@shared/schemas'
import type { CreateShareUploadRequest } from '@shared/schemas/share'
import type { ObjectUploadInstructions } from '@shared/types'
import type { Deps } from './deps'
import {
  abortUpload,
  completeUpload,
  createObject,
  hasEditorAccess,
  ObjectUploadSessionError,
  presignUploadSessionParts,
} from './object'
import {
  type ActorIdentity,
  AppError,
  badRequest,
  expired as expiredError,
  forbidden,
  type Matter,
  notFound,
  passwordRequired,
  quotaExceeded,
  type ShareRecord,
} from './ports'
import { checkAccessGate, folderRootPath, toUploadAccess } from './share'

export type ShareUploadDeps = Pick<
  Deps,
  | 'share'
  | 'org'
  | 'matter'
  | 'storages'
  | 's3'
  | 'objectUploadSessions'
  | 'downloaders'
  | 'downloadTasks'
  | 'quota'
  | 'torrents'
  | 'storageUsage'
  | 'audit'
>

// What every share-upload call carries from the request.
export type ShareUploadCaller = {
  token: string
  viewerId: string | null
  // Cookie-derived: 'ok' once the share password was verified.
  accessCookie: string | undefined
  now?: Date
}

type Gate = { ok: true; share: ShareRecord; folder: Matter; identity: ActorIdentity } | { ok: false; error: AppError }

const uploadsDisabled = () => forbidden('This share does not accept uploads')
const signInRequired = () =>
  new AppError(401, 'Sign in to upload to this share', { reason: 'SHARE_UPLOAD_SIGN_IN_REQUIRED' })

// The uploader recorded as each file's creator. A signed-in uploader is credited
// as themselves. Anyone else is a guest admitted by this share (the issuer), named
// by whatever they typed, so the owner sees who sent it and through which link.
export function shareUploaderIdentity(
  shareId: string,
  viewerId: string | null,
  guestName?: string | null,
): ActorIdentity {
  if (viewerId) return { type: 'user', ref: viewerId, issuer: null }
  return { type: 'guest', ref: guestName?.trim() || null, issuer: `share:${shareId}` }
}

// Whether `matter` was started by the same uploader through this share. A guest's
// name is not a credential, so guests match on the share that admitted them.
function startedBySameUploader(matter: Matter, uploader: ActorIdentity): boolean {
  if (matter.createdByActorType !== uploader.type) return false
  if (uploader.type === 'guest') return matter.createdByActorIssuer === uploader.issuer
  return matter.createdByActorRef === uploader.ref
}

async function gateShareUpload(
  deps: ShareUploadDeps,
  caller: ShareUploadCaller,
  guestName?: string | null,
): Promise<Gate> {
  const { token, viewerId, accessCookie, now = new Date() } = caller
  const resolved = await deps.share.resolveByToken(token)
  if (resolved.status === 'matter_trashed') return { ok: false, error: expiredError('File no longer available') }
  if (resolved.status !== 'ok') return { ok: false, error: notFound('Share not found or revoked') }

  const { share, matter, recipients } = resolved
  if (share.kind !== 'landing') return { ok: false, error: notFound('Share not found or revoked') }

  const access = toUploadAccess(share.uploadAccess)
  if (access === 'none' || matter.dirtype === DirType.FILE) return { ok: false, error: uploadsDisabled() }
  if (access === 'signed_in' && !viewerId) return { ok: false, error: signInRequired() }

  if (checkAccessGate(share.passwordHash, recipients, viewerId, accessCookie) === 'password_required')
    return { ok: false, error: passwordRequired() }
  if (share.expiresAt && share.expiresAt < now) return { ok: false, error: expiredError('Share has expired') }

  // The share writes as its owner: once the owner may no longer write to the
  // workspace, the link stops taking uploads.
  if (!(await hasEditorAccess(deps, { orgId: share.orgId, userId: share.creatorId })))
    return { ok: false, error: uploadsDisabled() }

  return { ok: true, share, folder: matter, identity: shareUploaderIdentity(share.id, viewerId, guestName) }
}

// Resolves a path relative to the shared folder to a workspace path, refusing any
// segment that could climb out of it.
export function resolveShareUploadParent(folder: { parent: string; name: string }, relativePath: string) {
  const segments = relativePath.split('/').filter((part) => part.trim() !== '')
  if (segments.some((part) => part === '.' || part === '..' || part.includes('\\'))) return null
  const root = folderRootPath(folder)
  return segments.length ? `${root}/${segments.join('/')}` : root
}

function isInsideFolder(parent: string, root: string): boolean {
  return parent === root || parent.startsWith(`${root}/`)
}

function shareUploadWorkflow(token: string, objectId: string, sessionId: string): ObjectUploadInstructions['workflow'] {
  const sessionPath = `/api/shares/${token}/uploads/${objectId}/sessions/${sessionId}`
  return {
    version: '1',
    upload: {
      method: 'PUT',
      urlField: 'parts[].url',
      headersField: 'parts[].headers',
      fileOffsetField: 'parts[].offset',
      contentLengthField: 'parts[].length',
      etagHeader: 'ETag',
    },
    complete: {
      operationId: 'completeShareUpload',
      method: 'POST',
      path: `${sessionPath}/completions`,
      partsBodyField: 'parts',
    },
    rePresign: {
      operationId: 'presignShareUploadParts',
      method: 'POST',
      path: `${sessionPath}/parts`,
      partNumbersBodyField: 'partNumbers',
    },
    abort: {
      operationId: 'abortShareUpload',
      method: 'DELETE',
      path: sessionPath,
    },
  }
}

// ─── POST /:token/uploads — start an upload into the shared folder ──────────

export type CreateShareUploadOutcome =
  | { ok: true; objectId: string; name: string; upload: ObjectUploadInstructions }
  | { ok: false; error: AppError }

export async function createShareUpload(
  deps: ShareUploadDeps,
  caller: ShareUploadCaller,
  input: CreateShareUploadRequest,
): Promise<CreateShareUploadOutcome> {
  const gate = await gateShareUpload(deps, caller, input.guestName)
  if (!gate.ok) return gate

  const parent = resolveShareUploadParent(gate.folder, input.parent ?? '')
  if (parent === null) return { ok: false, error: badRequest('Invalid path') }

  const result = await createObject(deps, {
    orgId: gate.share.orgId,
    actor: { kind: 'user', userId: gate.share.creatorId, identity: gate.identity },
    input: {
      name: input.name,
      type: input.type,
      size: input.size,
      parent,
      dirtype: DirType.FILE,
      onConflict: 'rename',
    },
  })
  if (!result.ok) {
    // Buying more capacity is the owner's call, never an uploader's.
    if ('capacityRequired' in result) return { ok: false, error: quotaExceeded() }
    return result
  }
  // A file always comes back as a draft with upload instructions.
  if (!('upload' in result)) throw new Error('share_upload_missing_instructions')

  return {
    ok: true,
    objectId: result.matter.id,
    name: result.matter.name,
    upload: {
      ...result.upload,
      workflow: shareUploadWorkflow(caller.token, result.matter.id, result.upload.sessionId),
    },
  }
}

// ─── Upload-session steps (re-presign / complete / abort) ───────────────────
// Each step re-checks the share, then confirms the object is a file this
// uploader started inside the shared folder. Anything else reads as not found,
// so a session id from elsewhere in the workspace is useless through a share.

export type ShareUploadSessionRef = { objectId: string; sessionId: string }

async function gateShareUploadSession(
  deps: ShareUploadDeps,
  caller: ShareUploadCaller,
  ref: ShareUploadSessionRef,
): Promise<{ ok: true; share: ShareRecord } | { ok: false; error: AppError }> {
  const gate = await gateShareUpload(deps, caller)
  if (!gate.ok) return gate

  const matter = await deps.matter.get(ref.objectId, gate.share.orgId)
  const ownsUpload =
    !!matter &&
    matter.dirtype === DirType.FILE &&
    startedBySameUploader(matter, gate.identity) &&
    isInsideFolder(matter.parent, folderRootPath(gate.folder))
  if (!ownsUpload) throw new ObjectUploadSessionError('not_found')
  return { ok: true, share: gate.share }
}

export async function presignShareUploadParts(
  deps: ShareUploadDeps,
  caller: ShareUploadCaller,
  ref: ShareUploadSessionRef,
  partNumbers: PresignObjectUploadPartsInput['partNumbers'],
) {
  const gate = await gateShareUploadSession(deps, caller, ref)
  if (!gate.ok) return gate
  const parts = await presignUploadSessionParts(deps, {
    orgId: gate.share.orgId,
    objectId: ref.objectId,
    sessionId: ref.sessionId,
    partNumbers,
  })
  return { ok: true as const, parts }
}

export type CompleteShareUploadOutcome = { ok: true; matter: Matter } | { ok: false; error: AppError }

export async function completeShareUpload(
  deps: ShareUploadDeps,
  caller: ShareUploadCaller,
  ref: ShareUploadSessionRef,
  parts: CompleteObjectUploadInput['parts'],
): Promise<CompleteShareUploadOutcome> {
  const gate = await gateShareUploadSession(deps, caller, ref)
  if (!gate.ok) return gate
  const result = await completeUpload(deps, {
    orgId: gate.share.orgId,
    objectId: ref.objectId,
    sessionId: ref.sessionId,
    parts,
    actorId: gate.share.creatorId,
  })
  if (!result.ok) {
    if ('error' in result) return result
    throw new ObjectUploadSessionError('not_found')
  }
  return { ok: true, matter: result.matter }
}

export async function abortShareUpload(
  deps: ShareUploadDeps,
  caller: ShareUploadCaller,
  ref: ShareUploadSessionRef,
): Promise<{ ok: true } | { ok: false; error: AppError }> {
  const gate = await gateShareUploadSession(deps, caller, ref)
  if (!gate.ok) return gate
  await abortUpload(deps, {
    orgId: gate.share.orgId,
    objectId: ref.objectId,
    sessionId: ref.sessionId,
    actorId: gate.share.creatorId,
  })
  return { ok: true }
}
