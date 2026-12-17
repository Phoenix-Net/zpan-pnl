import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const URI = 'otpauth://totp/ZPan:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=ZPan'

const state = vi.hoisted(() => ({
  twoFactorEnabled: false,
  providers: ['credential'] as string[],
}))

const mocks = vi.hoisted(() => ({
  enable: vi.fn(),
  verifyTotp: vi.fn(),
  disable: vi.fn(),
  generateBackupCodes: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

vi.mock('@/hooks/use-site-config', () => ({
  useSiteConfig: () => ({ data: { site: { name: 'Lab Drive' } } }),
}))

vi.mock('@/lib/auth-client', () => ({
  authClient: {
    listAccounts: async () => ({ data: state.providers.map((providerId) => ({ providerId })), error: null }),
    twoFactor: mocks,
  },
  useSession: () => ({ data: { user: { email: 'alice@example.com', twoFactorEnabled: state.twoFactorEnabled } } }),
}))

const { TwoFactorSettings, totpSecretFromURI } = await import('./two-factor-settings')

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return render(<TwoFactorSettings />, { wrapper })
}

async function click(name: string) {
  const button = await screen.findByRole('button', { name })
  await act(async () => {
    fireEvent.click(button)
  })
}

beforeEach(() => {
  state.twoFactorEnabled = false
  state.providers = ['credential']
  mocks.enable.mockResolvedValue({
    data: { method: 'totp', totpURI: URI, backupCodes: ['code-one', 'code-two'] },
    error: null,
  })
  mocks.verifyTotp.mockResolvedValue({ data: { token: 't' }, error: null })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('two-factor settings [spec: two-factor/settings]', () => {
  it('sets up TOTP: password, QR code and key, confirming code, then backup codes', async () => {
    renderCard()
    await click('settings.twoFactor.enable')

    fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'hunter22hunter' } })
    await click('settings.twoFactor.continue')
    expect(mocks.enable).toHaveBeenCalledWith({ password: 'hunter22hunter', issuer: 'Lab Drive', method: 'totp' })

    expect(screen.getByTitle('settings.twoFactor.qrLabel')).toBeTruthy()
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('auth.twoFactor.codeLabel'), { target: { value: '123 456' } })
    await click('settings.twoFactor.confirm')
    expect(mocks.verifyTotp).toHaveBeenCalledWith({ code: '123456' })

    expect(screen.getByText('settings.twoFactor.backupCodesTitle')).toBeTruthy()
    expect(screen.getByText('code-one')).toBeTruthy()
    expect(screen.getByText('code-two')).toBeTruthy()
  })

  it('keeps the dialog open with the error when the password is wrong', async () => {
    mocks.enable.mockResolvedValue({ data: null, error: { message: 'Invalid password' } })
    renderCard()
    await click('settings.twoFactor.enable')
    fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'wrong' } })
    await click('settings.twoFactor.continue')

    expect(screen.getByText('Invalid password')).toBeTruthy()
    expect(screen.queryByTitle('settings.twoFactor.qrLabel')).toBeNull()
  })

  it('offers turning off and new backup codes once it is on', async () => {
    state.twoFactorEnabled = true
    mocks.disable.mockResolvedValue({ data: { status: true }, error: null })
    renderCard()

    expect(await screen.findByText('settings.twoFactor.statusOn')).toBeTruthy()
    await click('settings.twoFactor.disable')
    fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'hunter22hunter' } })
    await click('settings.twoFactor.continue')

    expect(mocks.disable).toHaveBeenCalledWith({ password: 'hunter22hunter' })
  })

  it('stays hidden for accounts without a password', async () => {
    state.providers = ['github']
    const { container } = renderCard()
    await act(async () => {})

    expect(container.textContent).toBe('')
  })
})

describe('totpSecretFromURI', () => {
  it('reads the base32 secret and tolerates a malformed URI', () => {
    expect(totpSecretFromURI(URI)).toBe('JBSWY3DPEHPK3PXP')
    expect(totpSecretFromURI('not a uri')).toBe('')
  })
})
