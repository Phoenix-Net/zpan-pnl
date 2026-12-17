import { createHmac } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '../db/schema'
import { adminHeaders, authedHeaders, createTestApp } from '../test/setup'

const ORIGIN = 'http://localhost:3000'
const EMAIL = 'totp@example.com'
const PASSWORD = 'password123456'

type TestApp = Awaited<ReturnType<typeof createTestApp>>['app']

// RFC 4648 base32, as used in otpauth:// URIs.
function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const char of input.replace(/=+$/, '').toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(char)
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

// RFC 6238 TOTP: 30-second steps, 6 digits, HMAC-SHA1.
function totp(uri: string, at = Date.now()): string {
  const secret = base32Decode(new URL(uri).searchParams.get('secret') ?? '')
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)))
  const hmac = createHmac('sha1', secret).update(counter).digest()
  const offset = hmac[hmac.length - 1] & 0x0f
  const binary = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3]
  const code = binary % 1_000_000
  return code.toString().padStart(6, '0')
}

function cookiesOf(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')
}

function post(app: TestApp, path: string, body: unknown, cookie?: string) {
  return app.request(`/api/auth${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  })
}

async function sessionUser(app: TestApp, cookie: string) {
  const res = await app.request('/api/auth/get-session', { headers: { Cookie: cookie, Origin: ORIGIN } })
  const body = (await res.json()) as { user?: { id: string; email: string; twoFactorEnabled?: boolean } } | null
  return body?.user ?? null
}

// Signs up a user and turns on TOTP the way the settings page does.
async function userWithTwoFactor(existing?: Awaited<ReturnType<typeof createTestApp>>) {
  const { app } = existing ?? (await createTestApp())
  const headers = await authedHeaders(app, EMAIL, PASSWORD)
  const enable = await post(app, '/two-factor/enable', { password: PASSWORD, issuer: 'ZPan Test' }, headers.Cookie)
  expect(enable.status).toBe(200)
  const { totpURI, backupCodes } = (await enable.json()) as { totpURI: string; backupCodes: string[] }
  const confirm = await post(app, '/two-factor/verify-totp', { code: totp(totpURI) }, headers.Cookie)
  expect(confirm.status).toBe(200)
  // Confirming replaces the session, so later calls use the one it returns.
  return { app, totpURI, backupCodes, sessionCookie: cookiesOf(confirm) }
}

describe('two-factor authentication', () => {
  it('turns on only after a code from the authenticator confirms it [spec: two-factor/enable-requires-code]', async () => {
    const { app } = await createTestApp()
    const headers = await authedHeaders(app, EMAIL, PASSWORD)

    const wrongPassword = await post(app, '/two-factor/enable', { password: 'not-my-password' }, headers.Cookie)
    expect(wrongPassword.status).toBe(400)

    const enable = await post(app, '/two-factor/enable', { password: PASSWORD, issuer: 'ZPan Test' }, headers.Cookie)
    const { totpURI, backupCodes } = (await enable.json()) as { totpURI: string; backupCodes: string[] }
    expect(totpURI).toMatch(/^otpauth:\/\/totp\/ZPan%20Test:/)
    expect(backupCodes.length).toBeGreaterThan(0)
    expect((await sessionUser(app, headers.Cookie))?.twoFactorEnabled).toBe(false)

    const wrongCode = await post(app, '/two-factor/verify-totp', { code: '000000' }, headers.Cookie)
    expect(wrongCode.status).toBe(401)
    expect((await sessionUser(app, headers.Cookie))?.twoFactorEnabled).toBe(false)

    const confirm = await post(app, '/two-factor/verify-totp', { code: totp(totpURI) }, headers.Cookie)
    expect(confirm.status).toBe(200)
    expect((await sessionUser(app, cookiesOf(confirm)))?.twoFactorEnabled).toBe(true)
  })

  it('holds back the session of a password sign-in until a valid code [spec: two-factor/sign-in-challenge]', async () => {
    const { app, totpURI } = await userWithTwoFactor()

    const signIn = await post(app, '/sign-in/email', { email: EMAIL, password: PASSWORD })
    expect(signIn.status).toBe(200)
    expect(await signIn.json()).toMatchObject({ twoFactorRedirect: true, twoFactorMethods: ['totp'] })
    const challenge = cookiesOf(signIn)
    expect(await sessionUser(app, challenge)).toBeNull()

    const wrong = await post(app, '/two-factor/verify-totp', { code: '000000' }, challenge)
    expect(wrong.status).toBe(401)
    expect(await sessionUser(app, challenge)).toBeNull()

    const verified = await post(app, '/two-factor/verify-totp', { code: totp(totpURI) }, challenge)
    expect(verified.status).toBe(200)
    expect((await sessionUser(app, cookiesOf(verified)))?.email).toBe(EMAIL)
  })

  it('accepts a backup code once [spec: two-factor/backup-code]', async () => {
    const { app, backupCodes } = await userWithTwoFactor()
    const [code] = backupCodes

    const first = await post(app, '/sign-in/email', { email: EMAIL, password: PASSWORD })
    const used = await post(app, '/two-factor/verify-backup-code', { code }, cookiesOf(first))
    expect(used.status).toBe(200)
    expect((await sessionUser(app, cookiesOf(used)))?.email).toBe(EMAIL)

    const second = await post(app, '/sign-in/email', { email: EMAIL, password: PASSWORD })
    const reused = await post(app, '/two-factor/verify-backup-code', { code }, cookiesOf(second))
    expect(reused.status).toBe(401)
  })

  it('stops challenging sign-ins once turned off [spec: two-factor/disable]', async () => {
    const { app, sessionCookie } = await userWithTwoFactor()

    const disable = await post(app, '/two-factor/disable', { password: PASSWORD }, sessionCookie)
    expect(disable.status).toBe(200)

    const signIn = await post(app, '/sign-in/email', { email: EMAIL, password: PASSWORD })
    expect(await signIn.json()).not.toHaveProperty('twoFactorRedirect')
    expect((await sessionUser(app, cookiesOf(signIn)))?.email).toBe(EMAIL)
  })
})

describe('admin two-factor reset', () => {
  it('lets an admin clear a user who lost their authenticator [spec: two-factor/admin-reset]', async () => {
    const ctx = await createTestApp()
    const admin = await adminHeaders(ctx.app)
    const { app, sessionCookie } = await userWithTwoFactor(ctx)
    const user = await sessionUser(app, sessionCookie)
    const userId = user?.id ?? ''

    const byUser = await post(app, '/admin/reset-two-factor', { userId }, sessionCookie)
    expect(byUser.status).toBe(403)

    const reset = await post(app, '/admin/reset-two-factor', { userId }, admin.Cookie)
    expect(reset.status).toBe(200)

    const signIn = await post(app, '/sign-in/email', { email: EMAIL, password: PASSWORD })
    expect(await signIn.json()).not.toHaveProperty('twoFactorRedirect')
    expect((await sessionUser(app, cookiesOf(signIn)))?.twoFactorEnabled).toBe(false)

    const events = await ctx.db.select().from(auditEvents).where(eq(auditEvents.action, 'user_two_factor_reset'))
    expect(events.map((event) => event.targetId)).toEqual([userId])
  })

  it('refuses an admin resetting their own two-factor', async () => {
    const ctx = await createTestApp()
    const admin = await adminHeaders(ctx.app)
    const self = await sessionUser(ctx.app, admin.Cookie)

    const res = await post(ctx.app, '/admin/reset-two-factor', { userId: self?.id }, admin.Cookie)
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'CANNOT_RESET_OWN_TWO_FACTOR' })
  })
})
