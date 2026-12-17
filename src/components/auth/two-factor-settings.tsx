import { useQuery } from '@tanstack/react-query'
import { QRCodeSVG } from 'qrcode.react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useSiteConfig } from '@/hooks/use-site-config'
import { authClient, useSession } from '@/lib/auth-client'

type Flow =
  | { step: 'closed' }
  | { step: 'password'; action: 'enable' | 'disable' | 'backup-codes' }
  | { step: 'scan'; totpURI: string; backupCodes: string[] }
  | { step: 'backup-codes'; backupCodes: string[] }

const accountsQueryKey = ['auth', 'accounts'] as const

/** The base32 secret inside an otpauth:// URI, for people who type it in instead of scanning. */
export function totpSecretFromURI(uri: string): string {
  try {
    return new URL(uri).searchParams.get('secret') ?? ''
  } catch {
    return ''
  }
}

/**
 * Optional TOTP second factor for password sign-ins. Hidden for accounts that
 * only sign in through a social or OIDC provider: those sign-ins are never
 * challenged, and turning two-factor on needs the account password.
 */
export function TwoFactorSettings() {
  const { t } = useTranslation()
  const { data: session } = useSession()
  const { data: siteConfig } = useSiteConfig()
  const accounts = useQuery({
    queryKey: accountsQueryKey,
    queryFn: async () => {
      const { data, error } = await authClient.listAccounts()
      if (error) throw error
      return data
    },
  })
  const [flow, setFlow] = useState<Flow>({ step: 'closed' })
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  const hasPassword = accounts.data?.some((account) => account.providerId === 'credential') ?? false
  if (!session || !hasPassword) return null
  const enabled = Boolean((session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled)

  function open(action: 'enable' | 'disable' | 'backup-codes') {
    setPassword('')
    setCode('')
    setError('')
    setFlow({ step: 'password', action })
  }

  function close() {
    setFlow({ step: 'closed' })
    setPassword('')
    setCode('')
    setError('')
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault()
    if (flow.step !== 'password') return
    setError('')
    setPending(true)
    try {
      if (flow.action === 'enable') {
        const { data, error } = await authClient.twoFactor.enable({
          password,
          issuer: siteConfig?.site.name || 'ZPan',
          method: 'totp',
        })
        if (error) return setError(error.message ?? t('settings.twoFactor.failed'))
        if (data.method !== 'totp') return setError(t('settings.twoFactor.failed'))
        setCode('')
        setFlow({ step: 'scan', totpURI: data.totpURI, backupCodes: data.backupCodes })
      } else if (flow.action === 'disable') {
        const { error } = await authClient.twoFactor.disable({ password })
        if (error) return setError(error.message ?? t('settings.twoFactor.failed'))
        toast.success(t('settings.twoFactor.disabled'))
        close()
      } else {
        const { data, error } = await authClient.twoFactor.generateBackupCodes({ password })
        if (error) return setError(error.message ?? t('settings.twoFactor.failed'))
        setFlow({ step: 'backup-codes', backupCodes: data.backupCodes })
      }
    } finally {
      setPassword('')
      setPending(false)
    }
  }

  async function confirmCode(e: React.FormEvent) {
    e.preventDefault()
    if (flow.step !== 'scan') return
    setError('')
    setPending(true)
    try {
      const { error } = await authClient.twoFactor.verifyTotp({ code: code.replace(/\s+/g, '') })
      if (error) return setError(error.message ?? t('auth.twoFactor.invalidCode'))
      toast.success(t('settings.twoFactor.enabled'))
      setFlow({ step: 'backup-codes', backupCodes: flow.backupCodes })
    } finally {
      setPending(false)
    }
  }

  async function copyCodes(codes: string[]) {
    try {
      await navigator.clipboard.writeText(codes.join('\n'))
      toast.success(t('settings.twoFactor.codesCopied'))
    } catch {
      toast.error(t('settings.twoFactor.copyFailed'))
    }
  }

  const passwordTitle =
    flow.step === 'password'
      ? {
          enable: t('settings.twoFactor.enableTitle'),
          disable: t('settings.twoFactor.disableTitle'),
          'backup-codes': t('settings.twoFactor.regenerateTitle'),
        }[flow.action]
      : ''

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle>{t('settings.twoFactor.title')}</CardTitle>
            <Badge variant={enabled ? 'default' : 'secondary'}>
              {enabled ? t('settings.twoFactor.statusOn') : t('settings.twoFactor.statusOff')}
            </Badge>
          </div>
          <CardDescription>{t('settings.twoFactor.description')}</CardDescription>
        </CardHeader>
        <CardFooter className="justify-end gap-2 border-t bg-muted/30">
          {enabled ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => open('backup-codes')}>
                {t('settings.twoFactor.regenerate')}
              </Button>
              <Button type="button" variant="destructive" size="sm" onClick={() => open('disable')}>
                {t('settings.twoFactor.disable')}
              </Button>
            </>
          ) : (
            <Button type="button" size="sm" onClick={() => open('enable')}>
              {t('settings.twoFactor.enable')}
            </Button>
          )}
        </CardFooter>
      </Card>

      <Dialog open={flow.step !== 'closed'} onOpenChange={(isOpen) => !isOpen && close()}>
        <DialogContent className="max-w-md">
          {flow.step === 'password' && (
            <form onSubmit={submitPassword} className="space-y-4">
              <DialogHeader>
                <DialogTitle>{passwordTitle}</DialogTitle>
                <DialogDescription>{t('settings.twoFactor.passwordPrompt')}</DialogDescription>
              </DialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor="two-factor-password">{t('auth.password')}</Label>
                <Input
                  id="two-factor-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={close}>
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  variant={flow.action === 'disable' ? 'destructive' : 'default'}
                  disabled={pending || !password}
                >
                  {pending ? t('common.loading') : t('settings.twoFactor.continue')}
                </Button>
              </DialogFooter>
            </form>
          )}

          {flow.step === 'scan' && (
            <form onSubmit={confirmCode} className="space-y-4">
              <DialogHeader>
                <DialogTitle>{t('settings.twoFactor.scanTitle')}</DialogTitle>
                <DialogDescription>{t('settings.twoFactor.scanDescription')}</DialogDescription>
              </DialogHeader>
              <div className="flex justify-center rounded-md bg-white p-4">
                <QRCodeSVG value={flow.totpURI} size={176} title={t('settings.twoFactor.qrLabel')} />
              </div>
              <div className="space-y-1.5">
                <p className="text-sm text-muted-foreground">{t('settings.twoFactor.manualEntry')}</p>
                <code className="block break-all rounded-md bg-muted px-3 py-2 font-mono text-sm">
                  {totpSecretFromURI(flow.totpURI)}
                </code>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="two-factor-setup-code">{t('auth.twoFactor.codeLabel')}</Label>
                <Input
                  id="two-factor-setup-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={close}>
                  {t('common.cancel')}
                </Button>
                <Button type="submit" disabled={pending || !code.trim()}>
                  {pending ? t('auth.twoFactor.verifying') : t('settings.twoFactor.confirm')}
                </Button>
              </DialogFooter>
            </form>
          )}

          {flow.step === 'backup-codes' && (
            <div className="space-y-4">
              <DialogHeader>
                <DialogTitle>{t('settings.twoFactor.backupCodesTitle')}</DialogTitle>
                <DialogDescription>{t('settings.twoFactor.backupCodesDescription')}</DialogDescription>
              </DialogHeader>
              <ul className="grid grid-cols-2 gap-2 rounded-md bg-muted p-3 font-mono text-sm">
                {flow.backupCodes.map((backupCode) => (
                  <li key={backupCode}>{backupCode}</li>
                ))}
              </ul>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => copyCodes(flow.backupCodes)}>
                  {t('settings.twoFactor.copyCodes')}
                </Button>
                <Button type="button" onClick={close}>
                  {t('settings.twoFactor.done')}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
