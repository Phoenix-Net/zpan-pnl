import { and, eq } from 'drizzle-orm'
import { account, user } from '../../db/auth-schema'
import type { Database } from '../../platform/interface'
import type { ProfileRepo } from '../../usecases/ports'

export function createProfileRepo(db: Database): ProfileRepo {
  return {
    async getUserByUsername(username) {
      const rows = await db
        .select({ username: user.username, name: user.name, image: user.image })
        .from(user)
        .where(eq(user.username, username))
        .limit(1)

      const row = rows[0]
      if (!row?.username) return null
      return { username: row.username, name: row.name, image: row.image ?? null }
    },

    async setAvatar(userId, image) {
      await db.update(user).set({ image }).where(eq(user.id, userId))
    },

    async getAvatar(userId) {
      const [row] = await db.select({ image: user.image }).from(user).where(eq(user.id, userId)).limit(1)
      return row ? (row.image ?? null) : undefined
    },

    async findAccountAvatar(providerId, accountId) {
      const [row] = await db
        .select({ userId: account.userId, image: user.image })
        .from(account)
        .innerJoin(user, eq(user.id, account.userId))
        .where(and(eq(account.providerId, providerId), eq(account.accountId, accountId)))
        .limit(1)
      return row ? { userId: row.userId, image: row.image ?? null } : null
    },
  }
}
