import { eq } from 'drizzle-orm'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { providerAllowsSignUp, signUpProviderId } from '../auth'
import * as authSchema from '../db/auth-schema'
import * as schema from '../db/schema'
import { createTestApp } from '../test/setup'

const ISSUER = 'https://id.example.com'
const CLIENT_ID = 'zpan-client'

type TestCtx = Awaited<ReturnType<typeof createTestApp>>

afterEach(() => {
  vi.unstubAllGlobals()
})

function cookiesOf(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')
}

// A minimal OIDC provider: discovery, a signing key set, and a token endpoint that
// returns an ID token for `email`, carrying the nonce the authorize step sent.
async function stubIdentityProvider(email: string) {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
  const state = { nonce: '' }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === `${ISSUER}/.well-known/openid-configuration`) {
        return Response.json({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: `${ISSUER}/token`,
          jwks_uri: `${ISSUER}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
        })
      }
      if (url === `${ISSUER}/jwks`) return Response.json({ keys: [jwk] })
      if (url === `${ISSUER}/token`) {
        const idToken = await new SignJWT({ email, email_verified: true, name: 'SSO User', nonce: state.nonce })
          .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
          .setIssuer(ISSUER)
          .setAudience(CLIENT_ID)
          .setSubject(`sub-${email}`)
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(privateKey)
        return Response.json({ access_token: 'at', token_type: 'Bearer', expires_in: 300, id_token: idToken })
      }
      throw new Error(`unexpected fetch: ${url}`)
    }),
  )
  return state
}

async function closedSiteWithProvider(allowSignUp: boolean): Promise<TestCtx> {
  const ctx = await createTestApp()
  // The first user is always let in; take that slot so the gate applies.
  await ctx.app.request('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Admin', email: 'admin@example.com', password: 'password123456' }),
  })
  await ctx.db.insert(schema.systemOptions).values([
    { key: 'auth_signup_mode', value: 'closed' },
    {
      key: 'oauth_provider_pocket',
      value: JSON.stringify({
        providerId: 'pocket',
        type: 'oidc',
        clientId: CLIENT_ID,
        clientSecret: 'secret',
        enabled: true,
        discoveryUrl: `${ISSUER}/.well-known/openid-configuration`,
        scopes: ['openid', 'email', 'profile'],
        ...(allowSignUp ? { allowSignUp: true } : {}),
      }),
    },
  ])
  return ctx
}

// Runs the browser's side of an OIDC sign-in: start it, then come back to the
// callback with a code and the state the start step issued.
async function signInWithProvider(ctx: TestCtx, idp: { nonce: string }) {
  const start = await ctx.app.request('/api/auth/sign-in/social', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'pocket', callbackURL: 'http://localhost:3000/files' }),
  })
  expect(start.status).toBe(200)
  const authorize = new URL(((await start.json()) as { url: string }).url)
  idp.nonce = authorize.searchParams.get('nonce') ?? ''
  const state = authorize.searchParams.get('state') ?? ''
  return ctx.app.request(`/api/auth/callback/pocket?code=abc&state=${encodeURIComponent(state)}`, {
    headers: { Cookie: cookiesOf(start) },
  })
}

async function userExists(ctx: TestCtx, email: string) {
  const rows = await ctx.db.select().from(authSchema.user).where(eq(authSchema.user.email, email))
  return rows.length > 0
}

describe('OIDC sign-up when registration is closed [spec: auth-providers/sso-sign-up]', () => {
  it('creates the account through a provider that allows sign-up', async () => {
    const ctx = await closedSiteWithProvider(true)
    const idp = await stubIdentityProvider('new@example.com')

    const res = await signInWithProvider(ctx, idp)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('http://localhost:3000/files')
    expect(await userExists(ctx, 'new@example.com')).toBe(true)
  })

  it('still requires an invitation through a provider that does not', async () => {
    const ctx = await closedSiteWithProvider(false)
    const idp = await stubIdentityProvider('new@example.com')

    const res = await signInWithProvider(ctx, idp)
    expect(res.status).toBe(422)
    expect(await res.text()).toContain('An invitation is required to register')
    expect(await userExists(ctx, 'new@example.com')).toBe(false)
  })

  it('opens sign-up only for an external sign-in through that provider', () => {
    const configs = {
      oidc: [
        {
          providerId: 'pocket',
          type: 'oidc' as const,
          clientId: 'c',
          clientSecret: 's',
          enabled: true,
          allowSignUp: true,
        },
      ],
      builtin: [{ providerId: 'github', clientId: 'c', clientSecret: 's' }],
    }
    expect(providerAllowsSignUp(configs, signUpProviderId({ path: '/callback/:id', params: { id: 'pocket' } }))).toBe(
      true,
    )
    expect(providerAllowsSignUp(configs, signUpProviderId({ path: '/callback/:id', params: { id: 'github' } }))).toBe(
      false,
    )
    expect(providerAllowsSignUp(configs, signUpProviderId({ path: '/sign-up/email', params: {} }))).toBe(false)
    expect(providerAllowsSignUp(configs, signUpProviderId(undefined))).toBe(false)
  })
})
