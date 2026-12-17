import type { Context } from 'hono'
import type { Env } from '../../middleware/platform'
import { readSigninBackground } from '../../usecases/site/branding'

// Public read of the sign-in page's background image. The branding config links
// to it with a version query that changes on each upload, so a versioned request
// is cached for good; an unversioned one is revalidated.
export async function serveSigninBackground(c: Context<Env>) {
  const image = await readSigninBackground(c.get('deps'))
  if (!image) return c.body(null, 404)
  return c.body(image.bytes as Uint8Array<ArrayBuffer>, 200, {
    'Content-Type': image.contentType,
    'Cache-Control': c.req.query('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=60',
    'X-Content-Type-Options': 'nosniff',
  })
}
