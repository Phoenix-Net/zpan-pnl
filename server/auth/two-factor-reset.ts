import { APIError, type BetterAuthPlugin } from 'better-auth'
import { createAuthEndpoint, sessionMiddleware } from 'better-auth/api'
import { z } from 'zod'

export const TWO_FACTOR_RESET_ERROR_CODES = {
  ADMIN_ONLY: 'Only an administrator can reset two-factor authentication',
  CANNOT_RESET_OWN_TWO_FACTOR: 'Turn off your own two-factor authentication from your password settings',
} as const

export interface TwoFactorResetAudit {
  actorId: string
  targetUserId: string
  orgId: string | undefined
}

/**
 * Lets a site administrator clear another user's two-factor setup, for a user
 * who lost both their authenticator and their backup codes. It removes the
 * TOTP secret and backup codes, turns the flag off, and forgets trusted
 * devices, so a later setup starts clean. The user's password and sessions are
 * untouched.
 */
export function adminTwoFactorReset(options: {
  audit: (entry: TwoFactorResetAudit) => Promise<void>
}): BetterAuthPlugin {
  return {
    id: 'zpan-admin-two-factor-reset',
    $ERROR_CODES: Object.fromEntries(
      Object.entries(TWO_FACTOR_RESET_ERROR_CODES).map(([code, message]) => [code, { code, message }]),
    ) as BetterAuthPlugin['$ERROR_CODES'],
    endpoints: {
      adminResetTwoFactor: createAuthEndpoint(
        '/admin/reset-two-factor',
        {
          method: 'POST',
          use: [sessionMiddleware],
          body: z.object({ userId: z.string().min(1) }),
          metadata: { noStore: true },
        },
        async (ctx) => {
          const actor = ctx.context.session.user as { id: string; role?: string | null }
          if (actor.role !== 'admin') {
            throw new APIError('FORBIDDEN', {
              code: 'ADMIN_ONLY',
              message: TWO_FACTOR_RESET_ERROR_CODES.ADMIN_ONLY,
            })
          }
          const { userId } = ctx.body
          if (userId === actor.id) {
            throw new APIError('BAD_REQUEST', {
              code: 'CANNOT_RESET_OWN_TWO_FACTOR',
              message: TWO_FACTOR_RESET_ERROR_CODES.CANNOT_RESET_OWN_TWO_FACTOR,
            })
          }
          const target = await ctx.context.internalAdapter.findUserById(userId)
          if (!target) throw new APIError('NOT_FOUND', { code: 'USER_NOT_FOUND', message: 'User not found' })

          await ctx.context.adapter.deleteMany({ model: 'twoFactor', where: [{ field: 'userId', value: userId }] })
          await ctx.context.adapter.deleteMany({
            model: 'verification',
            where: [
              { field: 'value', value: userId },
              { field: 'identifier', operator: 'starts_with', value: 'trust-device-' },
            ],
          })
          await ctx.context.internalAdapter.updateUser(userId, { twoFactorEnabled: false })

          const orgId = (ctx.context.session.session as { activeOrganizationId?: string | null }).activeOrganizationId
          await options.audit({ actorId: actor.id, targetUserId: userId, orgId: orgId ?? undefined })
          return ctx.json({ success: true })
        },
      ),
    },
  }
}
