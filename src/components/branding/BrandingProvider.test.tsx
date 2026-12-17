import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrandingProvider, brandingStyleAttributes } from './BrandingProvider'

const siteConfig = vi.hoisted(() => ({ style: null as null | Record<string, string>, name: 'ZPan' }))

vi.mock('@/hooks/use-site-config', () => ({
  siteConfigQueryKey: ['site-config'],
  useSiteConfig: () => ({
    isLoading: false,
    data: siteConfig.style
      ? {
          site: { name: siteConfig.name },
          branding: {
            logoUrl: null,
            faviconUrl: null,
            wordmark: null,
            hidePoweredBy: false,
            theme: { mode: 'preset', preset: 'default', custom: null, configured: false, style: siteConfig.style },
          },
        }
      : undefined,
  }),
}))

const html = () => document.documentElement

afterEach(() => {
  cleanup()
  siteConfig.style = null
  siteConfig.name = 'ZPan'
  document.title = 'ZPan'
})

describe('BrandingProvider style levels [spec: branding/style-applied]', () => {
  it('writes the default levels on <html> before the site config loads', () => {
    render(<BrandingProvider>page</BrandingProvider>)

    expect(html().dataset).toMatchObject({
      zpanRadius: 'default',
      zpanButton: 'default',
      zpanDepth: 'default',
      zpanSigninBackground: 'plain',
      zpanWordmark: 'solid',
    })
  })

  it("writes the site's levels on <html> and removes them on unmount", () => {
    siteConfig.style = {
      radius: 'compact',
      button: 'pill',
      depth: 'raised',
      signin_background: 'spotlight',
      wordmark: 'gradient',
    }
    const { unmount } = render(<BrandingProvider>page</BrandingProvider>)

    expect(html().dataset).toMatchObject({
      zpanRadius: 'compact',
      zpanButton: 'pill',
      zpanDepth: 'raised',
      zpanSigninBackground: 'spotlight',
      zpanWordmark: 'gradient',
    })

    unmount()
    expect(html().hasAttribute('data-zpan-radius')).toBe(false)
    expect(html().hasAttribute('data-zpan-button')).toBe(false)
    expect(html().hasAttribute('data-zpan-depth')).toBe(false)
    expect(html().hasAttribute('data-zpan-signin-background')).toBe(false)
    expect(html().hasAttribute('data-zpan-wordmark')).toBe(false)
  })

  it('maps each option to its data attribute', () => {
    expect(
      brandingStyleAttributes({
        radius: 'rounded',
        button: 'default',
        depth: 'flat',
        signin_background: 'grid',
        wordmark: 'gradient',
        file_icons: 'theme',
      }),
    ).toEqual({
      'data-zpan-radius': 'rounded',
      'data-zpan-button': 'default',
      'data-zpan-depth': 'flat',
      'data-zpan-signin-background': 'grid',
      'data-zpan-wordmark': 'gradient',
      'data-zpan-file-icons': 'theme',
    })
  })
})

describe('BrandingProvider page title [spec: branding/site-name-title]', () => {
  it('keeps the default title until the site config loads, then shows the site name', () => {
    document.title = 'ZPan'
    const { rerender } = render(<BrandingProvider>page</BrandingProvider>)
    expect(document.title).toBe('ZPan')

    siteConfig.style = { radius: 'default', button: 'default', depth: 'default', signin_background: 'plain' }
    siteConfig.name = 'Lab Drive'
    rerender(<BrandingProvider>page</BrandingProvider>)
    expect(document.title).toBe('Lab Drive')
  })

  it('falls back to ZPan when the site name is blank', () => {
    siteConfig.style = { radius: 'default', button: 'default', depth: 'default', signin_background: 'plain' }
    siteConfig.name = '   '
    document.title = 'something else'
    render(<BrandingProvider>page</BrandingProvider>)
    expect(document.title).toBe('ZPan')
  })
})
