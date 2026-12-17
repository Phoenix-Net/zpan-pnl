import type { ProfileRepo } from '../usecases/ports'

type AvatarProfiles = Pick<ProfileRepo, 'getAvatar' | 'setAvatar' | 'findAccountAvatar'>

const MAX_PICTURE_URL_LENGTH = 2048
// A picture waits here between the profile read and the account insert, for a
// sign-in that creates the account (a new user, or one linked by email). Both
// happen in the same request; the cap and age only bound what a sign-in that
// never reaches the insert can leave behind.
const MAX_PENDING = 500
const PENDING_TTL_MS = 5 * 60 * 1000

/** The OIDC `picture` claim as an avatar URL: an http(s) URL of sane length, else null. */
export function oidcPictureUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PICTURE_URL_LENGTH) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

/**
 * Whether the identity provider's picture should replace the user's avatar: when
 * they have none, or when the current one came from the same host as the picture
 * (an earlier import from this provider). An avatar the user uploaded to ZPan is
 * never replaced.
 */
export function shouldImportPicture(current: string | null | undefined, picture: string): boolean {
  if (!current) return true
  if (current === picture) return false
  try {
    return new URL(current).host === new URL(picture).host
  } catch {
    return false
  }
}

async function importPicture(profiles: AvatarProfiles, userId: string, current: string | null, picture: string) {
  if (!shouldImportPicture(current, picture)) return
  await profiles.setAvatar(userId, picture)
}

/**
 * Keeps an OIDC user's avatar in step with their identity provider's `picture`
 * claim. Better Auth copies the claim only when it creates the user; this also
 * fills it in for users who signed up before, picks up a changed picture on each
 * sign-in, and covers an existing user who links the provider by email.
 */
export function createOidcAvatarSync(profiles: AvatarProfiles) {
  const pending = new Map<string, { picture: string; at: number }>()
  const keyOf = (providerId: string, accountId: string) => `${providerId}\u0000${accountId}`

  function remember(key: string, picture: string) {
    const now = Date.now()
    for (const [k, v] of pending) {
      if (pending.size < MAX_PENDING && now - v.at < PENDING_TTL_MS) break
      pending.delete(k)
    }
    pending.delete(key)
    pending.set(key, { picture, at: now })
  }

  return {
    /** A `mapProfileToUser` for one OIDC provider. Never fails the sign-in. */
    mapProfileToUser(providerId: string) {
      return async (profile: Record<string, unknown>) => {
        const picture = oidcPictureUrl(profile.image ?? profile.picture)
        const accountId = profile.id == null ? '' : String(profile.id)
        if (picture && accountId) {
          try {
            const linked = await profiles.findAccountAvatar(providerId, accountId)
            if (linked) await importPicture(profiles, linked.userId, linked.image, picture)
            else remember(keyOf(providerId, accountId), picture)
          } catch (error) {
            console.warn('[oidc-avatar] could not sync the profile picture', error)
          }
        }
        // Only a vetted URL reaches a new user's image.
        return { image: picture ?? undefined }
      }
    },

    /** Call from the account create hook: applies a picture held for this account. */
    async onAccountCreated(created: { providerId: string; accountId: string; userId: string }) {
      const key = keyOf(created.providerId, created.accountId)
      const held = pending.get(key)
      if (!held) return
      pending.delete(key)
      if (Date.now() - held.at >= PENDING_TTL_MS) return
      try {
        const current = await profiles.getAvatar(created.userId)
        if (current !== undefined) await importPicture(profiles, created.userId, current, held.picture)
      } catch (error) {
        console.warn('[oidc-avatar] could not sync the profile picture', error)
      }
    },
  }
}
