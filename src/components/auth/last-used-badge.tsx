import { useTranslation } from 'react-i18next'

/**
 * Marks the sign-in method used last: a small tag on the top edge of its button,
 * outside the label, so it reads the same on a filled or an outline button. The
 * button must be `relative`.
 */
export function LastUsedBadge() {
  const { t } = useTranslation()
  return (
    <span className="pointer-events-none absolute -top-2 right-3 rounded-full border bg-card px-2 text-[11px] font-medium leading-4 text-muted-foreground shadow-xs">
      {t('auth.lastUsed')}
    </span>
  )
}
