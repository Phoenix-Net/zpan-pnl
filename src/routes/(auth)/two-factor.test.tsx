import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The Radix checkbox measures itself; jsdom has no ResizeObserver.
class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= TestResizeObserver as unknown as typeof ResizeObserver

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  verifyTotp: vi.fn(),
  verifyBackupCode: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: { component: () => ReactNode }) => options,
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useNavigate: () => mocks.navigate,
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/components/auth/auth-layout', () => ({
  AuthCard: ({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) => (
    <section>
      <h1>{title}</h1>
      {children}
      {footer}
    </section>
  ),
  AuthFormError: ({ message }: { message: string }) => (message ? <p role="alert">{message}</p> : null),
}))

vi.mock('@/lib/auth-client', () => ({
  authClient: { twoFactor: { verifyTotp: mocks.verifyTotp, verifyBackupCode: mocks.verifyBackupCode } },
}))

const { Route } = await import('./two-factor')
const TwoFactorVerify = (Route as unknown as { component: () => ReactNode }).component

async function submitCode(value: string) {
  fireEvent.change(screen.getByLabelText(/auth\.twoFactor\.(codeLabel|backupCodeLabel)/), { target: { value } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'auth.twoFactor.verify' }))
  })
}

beforeEach(() => {
  window.sessionStorage.clear()
  mocks.verifyTotp.mockResolvedValue({ data: { token: 't' }, error: null })
  mocks.verifyBackupCode.mockResolvedValue({ data: { token: 't' }, error: null })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('two-factor sign-in page [spec: two-factor/verify-page]', () => {
  it('sends the authenticator code and continues to the files', async () => {
    render(<TwoFactorVerify />)
    await submitCode('123 456')

    expect(mocks.verifyTotp).toHaveBeenCalledWith({ code: '123456', trustDevice: false })
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/files' })
  })

  it('switches to a backup code and can trust the device', async () => {
    render(<TwoFactorVerify />)
    fireEvent.click(screen.getByRole('button', { name: 'auth.twoFactor.useBackupCode' }))
    fireEvent.click(screen.getByRole('checkbox'))
    await submitCode('abcde-12345')

    expect(mocks.verifyBackupCode).toHaveBeenCalledWith({ code: 'abcde-12345', trustDevice: true })
    expect(mocks.verifyTotp).not.toHaveBeenCalled()
  })

  it('shows the server error and stays on the page when the code is wrong', async () => {
    mocks.verifyTotp.mockResolvedValue({ data: null, error: { code: 'INVALID_CODE', message: 'Invalid code' } })
    render(<TwoFactorVerify />)
    await submitCode('000000')

    expect(screen.getByRole('alert').textContent).toBe('Invalid code')
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('asks to sign in again when the pending sign-in expired', async () => {
    mocks.verifyTotp.mockResolvedValue({
      data: null,
      error: { code: 'INVALID_TWO_FACTOR_COOKIE', message: 'Invalid two factor cookie' },
    })
    render(<TwoFactorVerify />)
    await submitCode('123456')

    expect(screen.getByRole('alert').textContent).toBe('auth.twoFactor.expired')
  })
})
