import { and, eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateId } from '../../shared/ids'
import { S3Service } from '../adapters/gateways/s3.js'
import { matters, shares } from '../db/schema.js'
import { authedHeaders, createTestApp } from '../test/setup.js'

type TestApp = Awaited<ReturnType<typeof createTestApp>>['app']
type TestDb = Awaited<ReturnType<typeof createTestApp>>['db']

const STORAGE_ID = 'StShareUpld'

async function insertStorage(db: TestDb) {
  const now = Date.now()
  await db.run(sql`
    INSERT OR IGNORE INTO storages (id, bucket, endpoint, region, access_key, secret_key, file_path, custom_host, capacity, used, status, created_at, updated_at)
    VALUES (${STORAGE_ID}, 'test-bucket', 'https://s3.amazonaws.com', 'us-east-1', 'AKIAIOSFODNN7EXAMPLE', 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', '', '', 0, 0, 'active', ${now}, ${now})
  `)
}

async function insertMatter(
  db: TestDb,
  orgId: string,
  opts: { id: string; name: string; parent?: string; folder?: boolean },
) {
  const now = Date.now()
  const folder = opts.folder ?? false
  await db.run(sql`
    INSERT INTO matters (id, org_id, alias, name, type, size, dirtype, parent, object, storage_id, status, created_at, updated_at)
    VALUES (${opts.id}, ${orgId}, ${`${opts.id}-alias`}, ${opts.name}, ${folder ? 'folder' : 'text/plain'}, ${folder ? 0 : 100},
      ${folder ? 1 : 0}, ${opts.parent ?? ''}, ${folder ? '' : 'some/key.txt'}, ${STORAGE_ID}, 'active', ${now}, ${now})
  `)
}

async function getOrgId(db: TestDb): Promise<string> {
  const rows = await db.all<{ id: string }>(sql`
    SELECT id FROM organization WHERE metadata LIKE '%"type":"personal"%' LIMIT 1
  `)
  return rows[0].id
}

function json(headers: Record<string, string>, body: unknown): RequestInit {
  return { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

type Upload = { id: string; name: string; upload: { sessionId: string; workflow: { complete: { path: string } } } }

async function startUpload(
  app: TestApp,
  token: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return app.request(
    `/api/shares/${token}/uploads`,
    json(headers, { name: 'hello.txt', type: 'text/plain', size: 100, parent: '', ...body }),
  )
}

async function completeUpload(app: TestApp, created: Upload, headers: Record<string, string> = {}) {
  return app.request(created.upload.workflow.complete.path, json(headers, { parts: [{ partNumber: 1, etag: 'abc' }] }))
}

// An owner with a "Inbox" folder shared with the given upload access.
async function setupShare(
  opts: { uploadAccess?: string; password?: string; folder?: boolean } = {},
): Promise<{ app: TestApp; db: TestDb; headers: Record<string, string>; orgId: string; token: string }> {
  const { app, db } = await createTestApp()
  const headers = await authedHeaders(app)
  await insertStorage(db)
  const orgId = await getOrgId(db)
  const folder = opts.folder ?? true
  await insertMatter(db, orgId, { id: 'SvUpInbox01', name: 'Inbox', folder })
  const res = await app.request(
    '/api/shares',
    json(headers, {
      matterId: 'SvUpInbox01',
      kind: 'landing',
      ...(opts.password ? { password: opts.password } : {}),
      ...(opts.uploadAccess ? { uploadAccess: opts.uploadAccess } : {}),
    }),
  )
  if (res.status !== 201) throw new Error(`share create failed: ${res.status} ${await res.text()}`)
  const { token } = (await res.json()) as { token: string }
  return { app, db, headers, orgId, token }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(S3Service.prototype, 'deleteObject').mockResolvedValue(undefined)
  vi.spyOn(S3Service.prototype, 'presignUpload').mockResolvedValue('https://presigned-upload.example.com')
  vi.spyOn(S3Service.prototype, 'headObject').mockResolvedValue({ size: 100, contentType: 'text/plain', etag: 'abc' })
})

describe('creating an upload-enabled share', () => {
  it('records upload access and tells viewers they can upload [spec: shares/upload-create]', async () => {
    const { app, db, token } = await setupShare({ uploadAccess: 'anyone' })

    const rows = await db.select({ uploadAccess: shares.uploadAccess }).from(shares).where(eq(shares.token, token))
    expect(rows[0]?.uploadAccess).toBe('anyone')

    const view = (await (await app.request(`/api/shares/${token}`)).json()) as Record<string, unknown>
    expect(view.uploadAccess).toBe('anyone')
    expect(view.canUpload).toBe(true)
  })

  it('defaults to no uploads', async () => {
    const { app, token } = await setupShare()
    const view = (await (await app.request(`/api/shares/${token}`)).json()) as Record<string, unknown>
    expect(view.uploadAccess).toBe('none')
    expect(view.canUpload).toBe(false)
  })

  it('refuses uploads on a file share or a direct share [spec: shares/upload-needs-folder]', async () => {
    const { app, db } = await createTestApp()
    const headers = await authedHeaders(app)
    await insertStorage(db)
    const orgId = await getOrgId(db)
    await insertMatter(db, orgId, { id: 'SvUpFile001', name: 'a.txt' })

    const fileRes = await app.request(
      '/api/shares',
      json(headers, { matterId: 'SvUpFile001', kind: 'landing', uploadAccess: 'anyone' }),
    )
    expect(fileRes.status).toBe(400)
    expect(JSON.stringify(await fileRes.json())).toContain('UPLOAD_NEEDS_FOLDER')

    const directRes = await app.request(
      '/api/shares',
      json(headers, { matterId: 'SvUpFile001', kind: 'direct', uploadAccess: 'anyone' }),
    )
    expect(directRes.status).toBe(400)
    expect(JSON.stringify(await directRes.json())).toContain('DIRECT_NO_UPLOAD')
  })
})

describe('uploading through a share', () => {
  it('lets anyone with the link upload into the shared folder [spec: shares/upload-anonymous]', async () => {
    const { app, db, orgId, token } = await setupShare({ uploadAccess: 'anyone' })

    const startRes = await startUpload(app, token, {})
    expect(startRes.status).toBe(201)
    const created = (await startRes.json()) as Upload
    expect(created.upload.workflow.complete.path).toBe(
      `/api/shares/${token}/uploads/${created.id}/sessions/${created.upload.sessionId}/completions`,
    )

    const doneRes = await completeUpload(app, created)
    expect(doneRes.status).toBe(200)
    expect(await doneRes.json()).toEqual({ name: 'hello.txt', size: 100, type: 'text/plain' })

    const shareRow = await db.select({ id: shares.id }).from(shares).where(eq(shares.token, token))
    const [stored] = await db.select().from(matters).where(eq(matters.id, created.id))
    expect(stored).toMatchObject({
      orgId,
      parent: 'Inbox',
      name: 'hello.txt',
      status: 'active',
      createdByActorType: 'guest',
      createdByActorRef: null,
      createdByActorIssuer: `share:${shareRow[0]?.id}`,
    })
  })

  it('records the name a guest gives as the creator [spec: shares/upload-guest-name]', async () => {
    const { app, db, token } = await setupShare({ uploadAccess: 'anyone' })

    const created = (await (await startUpload(app, token, { guestName: '  Alice  ' })).json()) as Upload
    expect((await completeUpload(app, created)).status).toBe(200)

    const shareRow = await db.select({ id: shares.id }).from(shares).where(eq(shares.token, token))
    const [stored] = await db.select().from(matters).where(eq(matters.id, created.id))
    expect(stored).toMatchObject({
      createdByActorType: 'guest',
      createdByActorRef: 'Alice',
      createdByActorIssuer: `share:${shareRow[0]?.id}`,
    })
  })

  it('rejects a guest name that is too long or holds control characters', async () => {
    const { app, token } = await setupShare({ uploadAccess: 'anyone' })
    expect((await startUpload(app, token, { guestName: 'x'.repeat(65) })).status).toBe(400)
    expect((await startUpload(app, token, { guestName: 'a\u0007b' })).status).toBe(400)
  })

  it('ignores a guest name from a signed-in uploader', async () => {
    const { app, db, headers, token } = await setupShare({ uploadAccess: 'anyone' })
    const created = (await (await startUpload(app, token, { guestName: 'Someone else' }, headers)).json()) as Upload
    expect((await completeUpload(app, created, headers)).status).toBe(200)

    const [stored] = await db.select().from(matters).where(eq(matters.id, created.id))
    expect(stored?.createdByActorType).toBe('user')
    expect(stored?.createdByActorRef).not.toBe('Someone else')
  })

  it('uploads into a subfolder of the share', async () => {
    const { app, db, orgId, token } = await setupShare({ uploadAccess: 'anyone' })
    await insertMatter(db, orgId, { id: 'SvUpSub0001', name: 'photos', parent: 'Inbox', folder: true })

    const created = (await (await startUpload(app, token, { parent: 'photos' })).json()) as Upload
    expect((await completeUpload(app, created)).status).toBe(200)

    const [stored] = await db.select({ parent: matters.parent }).from(matters).where(eq(matters.id, created.id))
    expect(stored?.parent).toBe('Inbox/photos')
  })

  it('refuses uploads when the share does not allow them [spec: shares/upload-disabled]', async () => {
    const { app, token } = await setupShare()
    const res = await startUpload(app, token, {})
    expect(res.status).toBe(403)
  })

  it('requires sign-in for a signed-in-only share and credits the user [spec: shares/upload-sign-in]', async () => {
    const { app, db, token } = await setupShare({ uploadAccess: 'signed_in' })

    const anonymous = await startUpload(app, token, {})
    expect(anonymous.status).toBe(401)
    expect(JSON.stringify(await anonymous.json())).toContain('SHARE_UPLOAD_SIGN_IN_REQUIRED')

    const view = (await (await app.request(`/api/shares/${token}`)).json()) as Record<string, unknown>
    expect(view.canUpload).toBe(false)

    const visitor = await authedHeaders(app, `uploader-${generateId()}@example.com`)
    const visitorId = (await db.all<{ id: string }>(sql`SELECT id FROM user WHERE email LIKE 'uploader-%' LIMIT 1`))[0]
      ?.id
    const created = (await (await startUpload(app, token, {}, visitor)).json()) as Upload
    expect((await completeUpload(app, created, visitor)).status).toBe(200)

    const [stored] = await db.select().from(matters).where(eq(matters.id, created.id))
    expect(stored).toMatchObject({ createdByActorType: 'user', createdByActorRef: visitorId })
  })

  it("honours the share's password, expiry and revocation [spec: shares/upload-gates]", async () => {
    const locked = await setupShare({ uploadAccess: 'anyone', password: 'pw-123456' })
    expect((await startUpload(locked.app, locked.token, {})).status).toBe(401)
    const unlocked = await startUpload(locked.app, locked.token, {}, { Cookie: `sharetk_${locked.token}=ok` })
    expect(unlocked.status).toBe(201)

    const { app, db, headers, token } = await setupShare({ uploadAccess: 'anyone' })
    await db
      .update(shares)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(shares.token, token))
    expect((await startUpload(app, token, {})).status).toBe(410)

    await db.update(shares).set({ expiresAt: null }).where(eq(shares.token, token))
    const revoke = await app.request(`/api/shares/${token}/status`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'revoked' }),
    })
    expect(revoke.status).toBe(200)
    expect((await startUpload(app, token, {})).status).toBe(404)
  })

  it('renames instead of replacing an existing file [spec: shares/upload-no-overwrite]', async () => {
    const { app, db, orgId, token } = await setupShare({ uploadAccess: 'anyone' })
    await insertMatter(db, orgId, { id: 'SvUpExist01', name: 'hello.txt', parent: 'Inbox' })

    const created = (await (await startUpload(app, token, {})).json()) as Upload
    expect((await completeUpload(app, created)).status).toBe(200)

    const live = await db
      .select({ id: matters.id, name: matters.name, status: matters.status })
      .from(matters)
      .where(and(eq(matters.orgId, orgId), eq(matters.parent, 'Inbox')))
    expect(live).toHaveLength(2)
    expect(live.find((m) => m.id === 'SvUpExist01')).toMatchObject({ name: 'hello.txt', status: 'active' })
    expect(live.find((m) => m.id === created.id)?.name).not.toBe('hello.txt')
  })

  it('keeps uploads inside the shared folder [spec: shares/upload-scoped]', async () => {
    const { app, headers, token } = await setupShare({ uploadAccess: 'anyone' })

    for (const parent of ['../', '..', 'a/../..', './x']) {
      expect((await startUpload(app, token, { parent })).status, parent).toBe(400)
    }

    // An upload session the owner started in their own drive is not reachable
    // through the share, even with its ids.
    const own = await app.request(
      '/api/objects',
      json(headers, { name: 'mine.txt', type: 'text/plain', size: 100, parent: '', dirtype: 0 }),
    )
    const ownDraft = (await own.json()) as { id: string; upload: { sessionId: string } }
    const hijack = await app.request(
      `/api/shares/${token}/uploads/${ownDraft.id}/sessions/${ownDraft.upload.sessionId}/completions`,
      json({}, { parts: [{ partNumber: 1, etag: 'abc' }] }),
    )
    expect(hijack.status).toBe(404)
  })

  it('aborts an unfinished share upload and discards its draft', async () => {
    const { app, db, token } = await setupShare({ uploadAccess: 'anyone' })
    const created = (await (await startUpload(app, token, {})).json()) as Upload

    const res = await app.request(`/api/shares/${token}/uploads/${created.id}/sessions/${created.upload.sessionId}`, {
      method: 'DELETE',
    })
    expect(res.status).toBe(204)
    const [draft] = await db.select({ status: matters.status }).from(matters).where(eq(matters.id, created.id))
    expect(draft?.status ?? 'gone').not.toBe('active')
  })
})
