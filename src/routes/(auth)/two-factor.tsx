import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuthCard, AuthFormError } from '@/components/auth/auth-layout'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient } from '@/lib/auth-client'
import { clearSignInRedirect, loadSignInRedirect } from '@/lib/sign-in-redirect'

export const Route = createFileRoute('/(auth)/two-factor')({
  component: TwoFactorVerify,
})

type Method = 'totp' | 'backup'

// The second step of a password sign-in on an account with two-factor on. The
// pending sign-in lives in a short-lived cookie the server set; this page only
// sends the code.
function TwoFactorVerify() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [redirectTo] = useState(() =>
    loadSignInRedirect(window.location.search, window.location.origin, window.sessionStorage),
  )
  const [method, setMethod] = useState<Method>('totp')
  const [code, setCode] = useState('')
  const [trustDevice, setTrustDevice] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const value = code.trim()
      const result =
        method === 'totp'
          ? await authClient.twoFactor.verifyTotp({ code: value.replace(/\s+/g, ''), trustDevice })
          : await authClient.twoFactor.verifyBackupCode({ code: value, trustDevice })
      if (result.error) {
        setError(
          result.error.code === 'INVALID_TWO_FACTOR_COOKIE'
            ? t('auth.twoFactor.expired')
            : (result.error.message ?? t('auth.twoFactor.invalidCode')),
        )
        return
      }
      if (redirectTo) {
        clearSignInRedirect(window.sessionStorage)
        window.location.href = redirectTo
      } else {
        navigate({ to: '/files' })
      }
    } finally {
      setLoading(false)
    }
  }

  function switchMethod(next: Method) {
    setMethod(next)
    setCode('')
    setError('')
  }

  const backToSignIn = (
    <p>
      <Link to="/sign-in" className="font-medium text-primary hover:underline">
        {t('auth.twoFactor.backToSignIn')}
      </Link>
    </p>
  )

  return (
    <AuthCard
      title={t('auth.twoFactor.title')}
      subtitle={method === 'totp' ? t('auth.twoFactor.totpSubtitle') : t('auth.twoFactor.backupSubtitle')}
      footer={backToSignIn}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="two-factor-code">
            {method === 'totp' ? t('auth.twoFactor.codeLabel') : t('auth.twoFactor.backupCodeLabel')}
          </Label>
          <Input
            id="two-factor-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode={method === 'totp' ? 'numeric' : 'text'}
            autoComplete="one-time-code"
            maxLength={method === 'totp' ? 7 : 32}
            autoFocus
            required
          />
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="two-factor-trust"
            checked={trustDevice}
            onCheckedChange={(checked) => setTrustDevice(checked === true)}
          />
          <Label htmlFor="two-factor-trust" className="font-normal">
            {t('auth.twoFactor.trustDevice')}
          </Label>
        </div>
        <AuthFormError message={error} />
        <Button type="submit" className="w-full" disabled={loading || !code.trim()}>
          {loading ? t('auth.twoFactor.verifying') : t('auth.twoFactor.verify')}
        </Button>
        <Button
          type="button"
          variant="link"
          className="w-full"
          onClick={() => switchMethod(method === 'totp' ? 'backup' : 'totp')}
        >
          {method === 'totp' ? t('auth.twoFactor.useBackupCode') : t('auth.twoFactor.useAuthenticator')}
        </Button>
      </form>
    </AuthCard>
  )
}
