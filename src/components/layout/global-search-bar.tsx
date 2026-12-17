import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GlobalSearchDialog } from '@/components/layout/global-search-dialog'

function isApplePlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
}

/** One key of a shortcut, drawn as a keycap. */
function Keycap({ children }: { children: string }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border bg-background px-1 font-sans text-[11px] font-medium leading-none shadow-xs">
      {children}
    </kbd>
  )
}

export function GlobalSearchBar() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const modifier = isApplePlatform() ? '⌘' : 'Ctrl'

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      event.preventDefault()
      setOpen((current) => !current)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <>
      <button
        type="button"
        data-testid="global-search"
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        onClick={() => setOpen(true)}
        className="flex h-9 min-w-0 max-w-[480px] flex-1 items-center gap-2 rounded-md border bg-muted/60 px-3 text-left text-sm text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Search className="size-4 shrink-0" />
        <span className="flex-1 truncate">{t('common.globalSearchPlaceholder')}</span>
        <span
          data-testid="global-search-shortcut"
          className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground md:inline-flex"
        >
          <Keycap>{modifier}</Keycap>
          <span aria-hidden="true">+</span>
          <Keycap>K</Keycap>
        </span>
      </button>
      <GlobalSearchDialog open={open} onOpenChange={setOpen} />
    </>
  )
}
