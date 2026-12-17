import { ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'
import { Trans } from 'react-i18next'
import { useAuthBrand } from '@/components/auth/auth-brand'
import { PreferenceControls } from '@/components/layout/preference-controls'
import { Button } from '@/components/ui/button'
import { useFitText } from '@/components/ui/fit-text'

/**
 * The page behind every auth card: the canvas (or the branded background image, which
 * replaces the style's pattern), language and theme in the corner, and what the site runs on.
 */
export function AuthLayout({ children }: { children: ReactNode }) {
  const { showPoweredBy, backgroundUrl } = useAuthBrand()
  return (
    <div
      className="zpan-auth-backdrop relative isolate flex min-h-dvh flex-col bg-canvas"
      data-zpan-signin-image={backgroundUrl ? '' : undefined}
    >
      {backgroundUrl && (
        <div aria-hidden="true" data-testid="signin-background" className="absolute inset-0 -z-10">
          <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url("${backgroundUrl}")` }} />
          <div className="absolute inset-0 bg-black/15 dark:bg-black/45" />
        </div>
      )}
      <header className="flex justify-end p-2 sm:p-4">
        <PreferenceControls />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center px-4 pb-10">{children}</main>
      {showPoweredBy && (
        <footer
          className={
            backgroundUrl
              ? 'px-4 pb-6 text-center text-xs text-white/80 [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]'
              : 'px-4 pb-6 text-center text-xs text-muted-foreground'
          }
        >
          <Trans
            i18nKey="common.poweredBy"
            components={{
              repo: (
                // biome-ignore lint/a11y/useAnchorContent: Trans fills the anchor with the localized brand name
                <a
                  href="https://github.com/saltbo/zpan"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={
                    backgroundUrl
                      ? 'text-white transition-colors hover:text-white/80'
                      : 'text-foreground/70 transition-colors hover:text-foreground'
                  }
                />
              ),
            }}
          />
        </footer>
      )}
    </div>
  )
}

/**
 * One auth page: a card lifted off the canvas that opens with the site's logo, then
 * the page's title and its content. The site's name lives in the title alone, so
 * the logo carries no text of its own; where the title contains it, it is set as
 * the wordmark, which branding can style. `footer` sits under the card.
 */
export function AuthCard({
  title,
  subtitle,
  footer,
  children,
}: {
  title: string
  subtitle?: ReactNode
  footer?: ReactNode
  children?: ReactNode
}) {
  const { logoUrl, name } = useAuthBrand()
  // The title shrinks (20px → 15px) to stay on one line; a title too long even then wraps.
  const titleRef = useFitText<HTMLHeadingElement>({ max: 20, min: 15, content: title, overflow: 'wrap' })
  // The line under it does the same, from 14px to 12px.
  const subtitleRef = useFitText<HTMLDivElement>({ max: 14, min: 12, content: subtitle, overflow: 'wrap' })
  return (
    <div className="w-full max-w-sm space-y-6">
      <div className="space-y-6 rounded-xl border bg-card p-6 text-card-foreground shadow-sm">
        <div className="flex flex-col items-center gap-4 text-center">
          <img src={logoUrl} alt="" className="size-12 object-contain" />
          <div className="space-y-1.5">
            <h1 ref={titleRef} className="text-xl font-semibold leading-tight">
              <TitleWithWordmark title={title} name={name} />
            </h1>
            {subtitle && (
              <div ref={subtitleRef} className="text-sm text-muted-foreground">
                {subtitle}
              </div>
            )}
          </div>
        </div>
        {children}
      </div>
      {footer && <div className="text-center text-sm text-muted-foreground">{footer}</div>}
    </div>
  )
}

function TitleWithWordmark({ title, name }: { title: string; name: string }) {
  const at = title.indexOf(name)
  if (at < 0) return title
  return (
    <>
      {title.slice(0, at)}
      <span className="zpan-wordmark">{name}</span>
      {title.slice(at + name.length)}
    </>
  )
}

/** The line between sign-in providers and the email form. */
export function AuthDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="h-px flex-1 bg-border" />
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

/** A form-level error, shown above the submit button. */
export function AuthFormError({ message }: { message: string }) {
  if (!message) return null
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  )
}

/** Above three providers the email form folds behind this button, which says when email was the last method used. */
export function AuthEmailToggle({ label, onExpand }: { label: string; onExpand: () => void }) {
  return (
    <Button type="button" variant="ghost" className="w-full text-muted-foreground" onClick={onExpand}>
      {label}
      <ChevronDown className="size-4" />
    </Button>
  )
}
