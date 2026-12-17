import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createProfileRepo } from '../adapters/repos/profile'
import { account, user } from '../db/auth-schema'
import { createTestApp } from '../test/setup'
import { createOidcAvatarSync, oidcPictureUrl, shouldImportPicture } from './oidc-avatar'

const IDP_PICTURE = 'https://id.example.com/api/users/sub-1/picture.png'

type Db = Awaited<ReturnType<typeof createTestApp>>['db']

async function seedUser(db: Db, id: string, image: string | null) {
  await db.insert(user).values({ id, name: id, email: `${id}@example.com`, image })
}

async function seedAccount(db: Db, userId: string, providerId: string, accountId: string) {
  await db.insert(account).values({ id: `acc-${userId}`, userId, providerId, accountId })
}

async function imageOf(db: Db, id: string) {
  const [row] = await db.select({ image: user.image }).from(user).where(eq(user.id, id))
  return row?.image ?? null
}

describe('oidcPictureUrl', () => {
  it('accepts http(s) URLs and rejects everything else', () => {
    expect(oidcPictureUrl(IDP_PICTURE)).toBe(IDP_PICTURE)
    expect(oidcPictureUrl('http://idp.lan/pic.png')).toBe('http://idp.lan/pic.png')
    expect(oidcPictureUrl('javascript:alert(1)')).toBeNull()
    expect(oidcPictureUrl('data:image/png;base64,AAAA')).toBeNull()
    expect(oidcPictureUrl('not a url')).toBeNull()
    expect(oidcPictureUrl(`https://a.example.com/${'x'.repeat(2100)}`)).toBeNull()
    expect(oidcPictureUrl(undefined)).toBeNull()
  })
})

describe('shouldImportPicture', () => {
  it('fills an empty avatar and refreshes one from the same host, but keeps an uploaded one', () => {
    expect(shouldImportPicture(null, IDP_PICTURE)).toBe(true)
    expect(shouldImportPicture('https://id.example.com/old.png', IDP_PICTURE)).toBe(true)
    expect(shouldImportPicture(IDP_PICTURE, IDP_PICTURE)).toBe(false)
    expect(shouldImportPicture('/api/avatar-blobs/user/u1?v=abc', IDP_PICTURE)).toBe(false)
    expect(shouldImportPicture('https://images.example.org/user/u1?v=abc', IDP_PICTURE)).toBe(false)
  })
})

describe('OIDC avatar sync [spec: auth-providers/oidc-avatar]', () => {
  it('imports the picture for a linked user without an avatar on sign-in', async () => {
    const { db } = await createTestApp()
    await seedUser(db, 'u1', null)
    await seedAccount(db, 'u1', 'pocket', 'sub-1')

    const mapped = await createOidcAvatarSync(createProfileRepo(db)).mapProfileToUser('pocket')({
      id: 'sub-1',
      image: IDP_PICTURE,
    })
    expect(mapped).toEqual({ image: IDP_PICTURE })
    expect(await imageOf(db, 'u1')).toBe(IDP_PICTURE)
  })

  it('picks up a changed picture from the same provider', async () => {
    const { db } = await createTestApp()
    await seedUser(db, 'u1', 'https://id.example.com/api/users/sub-1/old.png')
    await seedAccount(db, 'u1', 'pocket', 'sub-1')

    await createOidcAvatarSync(createProfileRepo(db)).mapProfileToUser('pocket')({ id: 'sub-1', image: IDP_PICTURE })
    expect(await imageOf(db, 'u1')).toBe(IDP_PICTURE)
  })

  it('never replaces an avatar the user uploaded', async () => {
    const { db } = await createTestApp()
    await seedUser(db, 'u1', '/api/avatar-blobs/user/u1?v=abc')
    await seedAccount(db, 'u1', 'pocket', 'sub-1')

    await createOidcAvatarSync(createProfileRepo(db)).mapProfileToUser('pocket')({ id: 'sub-1', image: IDP_PICTURE })
    expect(await imageOf(db, 'u1')).toBe('/api/avatar-blobs/user/u1?v=abc')
  })

  it('applies the picture when the provider is linked to an existing user', async () => {
    const { db } = await createTestApp()
    await seedUser(db, 'u1', null)
    const sync = createOidcAvatarSync(createProfileRepo(db))

    // Profile read first: no account yet, so the picture waits for the account insert.
    await sync.mapProfileToUser('pocket')({ id: 'sub-1', image: IDP_PICTURE })
    expect(await imageOf(db, 'u1')).toBeNull()
    await sync.onAccountCreated({ providerId: 'pocket', accountId: 'sub-1', userId: 'u1' })
    expect(await imageOf(db, 'u1')).toBe(IDP_PICTURE)
  })

  it('passes no image on for a missing or unsafe picture', async () => {
    const { db } = await createTestApp()
    const map = createOidcAvatarSync(createProfileRepo(db)).mapProfileToUser('pocket')
    expect(await map({ id: 'sub-1' })).toEqual({ image: undefined })
    expect(await map({ id: 'sub-1', image: 'javascript:alert(1)' })).toEqual({ image: undefined })
  })
})
