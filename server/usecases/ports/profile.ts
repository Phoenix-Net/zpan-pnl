import type { PublicUser } from '@shared/schemas/profile'

export type { PublicUser } from '@shared/schemas/profile'

export interface ProfileRepo {
  getUserByUsername(username: string): Promise<PublicUser | null>
  setAvatar(userId: string, image: string | null): Promise<void>
  /** A user's current avatar; undefined when there is no such user. */
  getAvatar(userId: string): Promise<string | null | undefined>
  /** The user an external sign-in account belongs to, with their current avatar. */
  findAccountAvatar(providerId: string, accountId: string): Promise<{ userId: string; image: string | null } | null>
}
