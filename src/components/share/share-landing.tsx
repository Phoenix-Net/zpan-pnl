import { DirType } from '@shared/constants'
import type { ShareObjectItem } from '@shared/schemas'
import type { ShareView, StorageObject } from '@shared/types'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Download, File, Folder, HardDriveDownload, LogIn, Upload } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MarkdownContent } from '@/components/announcements/markdown-content'
import { FileManager } from '@/components/files/file-manager'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { uploadObjectSlices } from '@/components/upload/multipart-upload'
import type { UploadRunnerContext } from '@/components/upload/upload-queue'
import {
  ApiError,
  abortShareUpload,
  buildShareObjectUrl,
  completeShareUpload,
  createShareUpload,
  getShareReadme,
  listShareObjects,
  resolveSharePreviewUrl,
} from '@/lib/api'
import { useSession } from '@/lib/auth-client'
import { formatSize } from '@/lib/format'
import { FilePreview, isPreviewable } from './file-preview'
import { SaveToDriveDialog } from './save-to-drive-dialog'

interface ShareLandingProps {
  token: string
  share: ShareView
  onPasswordRequired?: () => void
}

function toStorageObject(item: ShareObjectItem): StorageObject {
  const now = new Date().toISOString()
  return {
    id: item.ref,
    orgId: '',
    alias: item.ref,
    name: item.name,
    type: item.type,
    size: item.size ?? 0,
    dirtype: item.isFolder ? DirType.USER_FOLDER : DirType.FILE,
    parent: '',
    object: item.ref,
    storageId: '',
    status: 'active',
    trashedAt: null,
    createdAt: now,
    updatedAt: now,
  }
}

function cancelled(): DOMException {
  return new DOMException('Upload cancelled', 'AbortError')
}

// Uploads one file into the shared folder at `parent` (relative to the share):
// start a session through the share, PUT the slices straight to storage, then
// complete it. The same flow as the drive's, scoped by the share token.
export async function uploadToShare(
  token: string,
  parent: string,
  file: File,
  ctx: UploadRunnerContext,
  guestName?: string,
) {
  ctx.setStatus('preparing')
  const name = guestName?.trim()
  const created = await createShareUpload(token, {
    name: file.name,
    type: file.type || undefined,
    size: file.size,
    parent,
    ...(name ? { guestName: name } : {}),
  })
  ctx.registerCleanup(() => abortShareUpload(token, created.id, created.upload.sessionId))
  if (ctx.signal.aborted) throw cancelled()

  ctx.setStatus('uploading')
  const parts = await uploadObjectSlices(created.upload, file, ctx)
  if (ctx.signal.aborted) throw cancelled()

  ctx.setStatus('confirming')
  await completeShareUpload(token, created.id, created.upload.sessionId, parts)
}

const GUEST_NAME_STORAGE_KEY = 'zpan.share.guest-name'
const GUEST_NAME_MAX = 64

function loadGuestName(): string {
  try {
    return localStorage.getItem(GUEST_NAME_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function saveGuestName(name: string) {
  try {
    if (name.trim()) localStorage.setItem(GUEST_NAME_STORAGE_KEY, name)
    else localStorage.removeItem(GUEST_NAME_STORAGE_KEY)
  } catch {
    // Storage may be unavailable (private mode); the name still applies this visit.
  }
}

function UploadNotice({
  token,
  share,
  isLoggedIn,
  guestName,
  onGuestNameChange,
}: {
  token: string
  share: ShareView
  isLoggedIn: boolean
  guestName: string
  onGuestNameChange: (name: string) => void
}) {
  const { t } = useTranslation()
  if (share.canUpload) {
    return (
      <div className="mb-3 space-y-3">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Upload className="size-4" aria-hidden="true" />
          {t('share.uploadsAccepted')}
        </p>
        {!isLoggedIn && (
          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="share-guest-name">{t('share.guestName')}</Label>
            <Input
              id="share-guest-name"
              value={guestName}
              maxLength={GUEST_NAME_MAX}
              autoComplete="name"
              onChange={(event) => onGuestNameChange(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t('share.guestNameHint')}</p>
          </div>
        )}
      </div>
    )
  }
  if (share.uploadAccess !== 'signed_in' || isLoggedIn) return null
  return (
    <div className="mb-3 flex flex-col gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
      <span className="text-muted-foreground">{t('share.uploadSignInHint')}</span>
      <Button asChild size="sm" variant="outline" className="h-9">
        <a href={`/sign-in?redirect=${encodeURIComponent(`/s/${token}`)}`}>
          <LogIn className="size-4" />
          {t('share.uploadSignIn')}
        </a>
      </Button>
    </div>
  )
}

function CreatorLink({ share, compact = false }: { share: ShareView; compact?: boolean }) {
  const { t } = useTranslation()
  if (!share.creatorUsername) return <span className="font-medium text-foreground">{share.creatorName}</span>

  return (
    <Link
      to="/u/$username"
      params={{ username: share.creatorUsername }}
      className={`${compact ? '-my-3 min-h-11' : 'min-h-11'} inline-flex items-center font-medium text-foreground transition-colors hover:text-primary hover:underline hover:underline-offset-4`}
    >
      {compact ? t('share.creatorLink', { name: share.creatorName }) : share.creatorName}
    </Link>
  )
}

function expiryText(expiresAt: string | null, noExpiry: string) {
  return expiresAt ? new Date(expiresAt).toLocaleDateString() : noExpiry
}

function ShareSummary({
  token,
  share,
  canSave,
  onSave,
}: {
  token: string
  share: ShareView
  canSave: boolean
  onSave: () => void
}) {
  const { t } = useTranslation()
  const Icon = share.matter.isFolder ? Folder : File
  const expiry = expiryText(share.expiresAt, t('share.noExpiry'))
  const downloadUrl = buildShareObjectUrl(token, share.rootRef)

  return (
    <section
      className="flex min-h-24 flex-col justify-between gap-5 pb-6 sm:flex-row sm:items-center"
      aria-labelledby="share-title"
    >
      <div className="flex min-w-0 items-center gap-3.5">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border bg-background text-primary">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h1 id="share-title" className="truncate text-lg font-semibold tracking-tight sm:text-xl">
            {share.matter.name}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span>{t('share.sharedByPrefix')}</span>
            <CreatorLink share={share} />
            {!share.matter.isFolder && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatSize(share.matter.size)}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{t('share.expiresValue', { date: expiry })}</span>
          </p>
        </div>
      </div>

      <div className="flex w-full shrink-0 flex-col-reverse gap-2 sm:w-auto sm:flex-row">
        {canSave && (
          <Button variant="outline" className="h-11" onClick={onSave}>
            <HardDriveDownload className="size-4" />
            {t('share.saveToDrive')}
          </Button>
        )}
        {!share.matter.isFolder && (
          <Button asChild className="h-11">
            <a href={downloadUrl} download={share.matter.name}>
              <Download className="size-4" />
              {t('share.downloadFile')}
            </a>
          </Button>
        )}
      </div>
    </section>
  )
}

function ShareInformation({ share }: { share: ShareView }) {
  const { t } = useTranslation()
  const type = share.matter.isFolder ? t('share.folderType') : share.matter.type
  const size = share.matter.isFolder ? '—' : formatSize(share.matter.size)
  const expiry = expiryText(share.expiresAt, t('share.noExpiry'))

  return (
    <section className="mt-4 overflow-hidden rounded-xl border bg-background p-5" aria-labelledby="share-info-title">
      <h2 id="share-info-title" className="text-sm font-semibold">
        {t('share.information')}
      </h2>
      <dl className="mt-3 grid grid-cols-2 border-t sm:grid-cols-5">
        <ShareInfoItem label={t('share.creator')}>
          <CreatorLink share={share} compact />
        </ShareInfoItem>
        <ShareInfoItem label={t('share.fileType')}>{type}</ShareInfoItem>
        <ShareInfoItem label={t('share.fileSize')}>{size}</ShareInfoItem>
        <ShareInfoItem label={t('share.downloadCount')}>
          {t('share.downloadCountValue', { count: share.downloads })}
        </ShareInfoItem>
        <ShareInfoItem label={t('share.expiry')}>{expiry}</ShareInfoItem>
      </dl>
    </section>
  )
}

function FolderReadme({ token, isCreator }: { token: string; isCreator: boolean }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['share-readme', token],
    queryFn: () => getShareReadme(token),
    retry: false,
  })

  if (!isCreator && (query.isPending || query.isError)) return null

  let content: ReactNode
  if (query.isPending) {
    content = <p className="py-6 text-sm text-muted-foreground">{t('common.loading')}</p>
  } else if (query.isError) {
    content = (
      <p className="py-6 text-sm text-muted-foreground">
        {query.error instanceof ApiError && query.error.status === 404
          ? t('share.readmeOwnerHint')
          : t('share.readmeLoadError')}
      </p>
    )
  } else {
    content = <MarkdownContent content={query.data.content} />
  }

  return (
    <section className="mt-4 overflow-hidden rounded-xl border bg-background p-5" aria-labelledby="readme-title">
      <h2 id="readme-title" className="border-b pb-4 text-sm font-semibold">
        README.md
      </h2>
      <div className="pt-2">{content}</div>
    </section>
  )
}

function ShareInfoItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 border-b py-4 pr-4 odd:border-r odd:pl-0 even:pl-4 sm:border-b-0 sm:border-r sm:pl-4 sm:first:pl-0 sm:last:border-r-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1.5 truncate text-sm">{children}</dd>
    </div>
  )
}

export function ShareLanding({ token, share, onPasswordRequired }: ShareLandingProps) {
  const { t } = useTranslation()
  const { data: session } = useSession()
  const isLoggedIn = !!session?.user
  const isCreator = !!share.creatorId && session?.user?.id === share.creatorId
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const [currentPath, setCurrentPath] = useState('')
  const [guestName, setGuestName] = useState(loadGuestName)
  const handleGuestNameChange = (name: string) => {
    setGuestName(name)
    saveGuestName(name)
  }
  const canSave = isLoggedIn && share.kind === 'landing'

  return (
    <>
      <ShareSummary token={token} share={share} canSave={canSave} onSave={() => setSaveDialogOpen(true)} />
      {share.matter.isFolder ? (
        <>
          <UploadNotice
            token={token}
            share={share}
            isLoggedIn={isLoggedIn}
            guestName={guestName}
            onGuestNameChange={handleGuestNameChange}
          />
          <FileManager
            initialPath={currentPath}
            onNavigatePath={setCurrentPath}
            rootName={share.matter.name}
            dataSource={{
              queryKeyPrefix: ['share-objects', token],
              resourceTypes: [],
              list: async (path, opts) => {
                const response = await listShareObjects(token, path, opts.pageToken)
                return {
                  items: response.items.map(toStorageObject),
                  nextPageToken: response.nextPageToken,
                }
              },
              getPreviewFile: async (item) =>
                item.dirtype === DirType.FILE
                  ? {
                      id: item.id,
                      name: item.name,
                      type: item.type,
                      size: item.size,
                      downloadUrl: buildShareObjectUrl(token, item.id),
                      previewUrl: isPreviewable(item.name, item.type)
                        ? await resolveSharePreviewUrl(token, item.id)
                        : undefined,
                    }
                  : null,
              download: async (item) => {
                window.open(buildShareObjectUrl(token, item.id), '_blank', 'noopener,noreferrer')
              },
              upload: share.canUpload
                ? (file, ctx) => uploadToShare(token, currentPath, file, ctx, isLoggedIn ? undefined : guestName)
                : undefined,
            }}
            capabilities={{
              selection: false,
              dragAndDrop: false,
              upload: share.canUpload,
              createFolder: false,
              rename: false,
              copy: false,
              move: false,
              trash: false,
              share: false,
            }}
            emptyStateLabel={t('share.folderEmpty')}
          />
          <FolderReadme token={token} isCreator={isCreator} />
        </>
      ) : (
        <>
          <FilePreview token={token} share={share} />
          <ShareInformation share={share} />
        </>
      )}
      {canSave && (
        <SaveToDriveDialog
          open={saveDialogOpen}
          onOpenChange={setSaveDialogOpen}
          token={token}
          onPasswordRequired={onPasswordRequired ?? (() => {})}
        />
      )}
    </>
  )
}
