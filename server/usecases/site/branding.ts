import {
  BRANDING_STYLE_OPTIONS,
  type BrandingConfig,
  type BrandingField,
  type BrandingStyle,
  type BrandingThemeConfig,
  type BrandingThemeMode,
  DEFAULT_BRANDING_STYLE,
  isBrandingStyleLevel,
  isBrandingThemePresetId,
} from '@shared/types'
import type { CacheService, SystemOptionsRepo } from '../ports'
import { invalidateSiteConfig } from './config-cache'

export type BrandingDeps = {
  systemOptions: SystemOptionsRepo
  cache?: CacheService
}

const LOGO_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const
const FAVICON_MIMES = ['image/png', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/svg+xml'] as const
// Caps apply to the raw uploaded bytes. Base64 inflates them by roughly 33%, so
// the limits also keep the public configz payload small.
export const MAX_LOGO_SIZE = 256 * 1024 // 256 KB
export const MAX_FAVICON_SIZE = 64 * 1024 // 64 KB

const SIGNIN_BACKGROUND_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const
// A photo-sized cap: base64 stays near 2 MB, inside what every database backend
// stores in one row.
export const MAX_SIGNIN_BACKGROUND_SIZE = 1536 * 1024 // 1.5 MB

// The sign-in background is too large for the public configz payload, so its
// bytes live under a key outside the `branding_` prefix (readBranding never
// loads them) and are served by their own route. The version marker under
// BRANDING_KEYS changes on every upload, so the URL can be cached forever.
export const SIGNIN_BACKGROUND_IMAGE_KEY = 'signin_background_image'
export const SIGNIN_BACKGROUND_PATH = '/api/branding/signin-background'

export const BRANDING_KEYS = {
  logo: 'branding_logo_url',
  favicon: 'branding_favicon_url',
  wordmark_text: 'branding_wordmark_text',
  hide_powered_by: 'branding_hide_powered_by',
  signin_background_version: 'branding_signin_background_version',
  theme_mode: 'branding_theme_mode',
  theme_preset: 'branding_theme_preset',
  theme_primary_color: 'branding_theme_primary_color',
  theme_primary_foreground: 'branding_theme_primary_foreground',
  theme_canvas_color: 'branding_theme_canvas_color',
  theme_sidebar_accent_color: 'branding_theme_sidebar_accent_color',
  theme_ring_color: 'branding_theme_ring_color',
  theme_radius: 'branding_theme_radius',
  theme_button: 'branding_theme_button',
  theme_depth: 'branding_theme_depth',
  theme_signin_background: 'branding_theme_signin_background',
  theme_wordmark: 'branding_theme_wordmark',
  theme_file_icons: 'branding_theme_file_icons',
} as const

const COLOR_KEYS = [
  'theme_mode',
  'theme_preset',
  'theme_primary_color',
  'theme_primary_foreground',
  'theme_canvas_color',
  'theme_sidebar_accent_color',
  'theme_ring_color',
] as const

const STYLE_KEYS = [
  'theme_radius',
  'theme_button',
  'theme_depth',
  'theme_signin_background',
  'theme_wordmark',
  'theme_file_icons',
] as const

const THEME_KEYS = [...COLOR_KEYS, ...STYLE_KEYS] as const

export type ThemeField = (typeof THEME_KEYS)[number]
export type ThemeUpdate = Partial<Record<ThemeField, string>>

export type BrandingUploadResult = { ok: true; url: string } | { ok: false; status: 400 | 413; error: string }

type BrandingImageField = 'logo' | 'favicon' | 'signin_background'

// The parsed, already-validated PUT payload. Multipart parsing, theme/color
// validation, and the wordmark-length check are http concerns; this usecase
// receives the extracted Files and primitive values and owns every write +
// the audit decision.
export type BrandingUpdateInput = {
  logoFile: File | null
  faviconFile: File | null
  signinBackgroundFile: File | null
  wordmarkText: string | null
  hidePoweredBy: boolean | null
  theme: ThemeUpdate
}

// On an image-upload failure the handler maps `status`/`error` straight to its
// response (400 invalid type, 413 too large) and names `field`, the rejected image. On success the freshly-read config
// is returned for serialization.
export type BrandingUpdateOutcome =
  | { ok: true; config: BrandingConfig; changedFields: string[] }
  | { ok: false; status: 400 | 413; error: string; field: BrandingImageField }

export async function readBranding(deps: Pick<BrandingDeps, 'systemOptions'>): Promise<BrandingConfig> {
  const keys = Object.values(BRANDING_KEYS)
  const rows = await deps.systemOptions.listByPrefix('branding_')
  const map = new Map(rows.filter((r) => (keys as readonly string[]).includes(r.key)).map((r) => [r.key, r.value]))
  const configured = COLOR_KEYS.some((field) => map.has(BRANDING_KEYS[field]))
  const mode = readThemeMode(map.get(BRANDING_KEYS.theme_mode))
  const preset = readThemePreset(map.get(BRANDING_KEYS.theme_preset))

  return {
    logo_url: map.get(BRANDING_KEYS.logo) ?? null,
    favicon_url: map.get(BRANDING_KEYS.favicon) ?? null,
    wordmark_text: map.get(BRANDING_KEYS.wordmark_text) ?? null,
    hide_powered_by: map.get(BRANDING_KEYS.hide_powered_by) === 'true',
    signin_background_url: signinBackgroundUrl(map.get(BRANDING_KEYS.signin_background_version)),
    theme: {
      mode,
      preset,
      custom: readCustomTheme(map),
      configured,
      style: readStyle(map),
    } satisfies BrandingThemeConfig,
  }
}

// Orchestrates the whole admin PUT: uploads each supplied image (short-circuit on
// the first failure, preserving logo-before-favicon ordering), persists the
// scalar + theme fields, records a single audit event when anything changed, and
// returns the re-read config. Mirrors the prior inline handler order exactly.
export async function applyBrandingUpdate(
  deps: BrandingDeps,
  input: BrandingUpdateInput,
): Promise<BrandingUpdateOutcome> {
  const { logoFile, faviconFile, signinBackgroundFile, wordmarkText, hidePoweredBy, theme } = input
  const changedFields: string[] = []

  if (logoFile) {
    const result = await uploadBrandingImage(deps, 'logo', logoFile)
    if (!result.ok) return { ...result, field: 'logo' }
    changedFields.push('logo')
  }

  if (faviconFile) {
    const result = await uploadBrandingImage(deps, 'favicon', faviconFile)
    if (!result.ok) return { ...result, field: 'favicon' }
    changedFields.push('favicon')
  }

  if (signinBackgroundFile) {
    const result = await uploadSigninBackground(deps, signinBackgroundFile)
    if (!result.ok) return { ...result, field: 'signin_background' }
    changedFields.push('signin_background')
  }

  if (wordmarkText !== null) {
    await setBrandingField(deps, 'wordmark_text', wordmarkText)
    changedFields.push('wordmark_text')
  }

  if (hidePoweredBy !== null) {
    await setBrandingField(deps, 'hide_powered_by', hidePoweredBy ? 'true' : 'false')
    changedFields.push('hide_powered_by')
  }

  for (const [field, value] of Object.entries(theme) as [ThemeField, string][]) {
    await setBrandingField(deps, field, value)
    changedFields.push(field)
  }

  if (changedFields.length > 0) await invalidateSiteConfig(deps)
  return { ok: true, config: await readBranding(deps), changedFields }
}

// Resets one branding field and audits it. A `theme*` field clears the entire
// theme (mode + preset + every custom color) — resetting any single theme knob
// returns the workspace to the unconfigured default. `field` is already
// validated against the allow-list by the http layer.
export async function resetBranding(deps: BrandingDeps, params: { field: BrandingField }): Promise<void> {
  const { field } = params
  if (field.startsWith('theme')) {
    await resetBrandingTheme(deps)
  } else if (field === 'signin_background') {
    await deps.systemOptions.delete(BRANDING_KEYS.signin_background_version)
    await deps.systemOptions.delete(SIGNIN_BACKGROUND_IMAGE_KEY)
  } else {
    await resetBrandingField(deps, field as keyof typeof BRANDING_KEYS)
  }
  await invalidateSiteConfig(deps)
}

// Encodes the uploaded file as a `data:` URI and stores it in the branding
// system option. No S3 / public storage is involved — the data URI is served
// inline through the public, cached GET /api/configz response.
export async function uploadBrandingImage(
  deps: Pick<BrandingDeps, 'systemOptions'>,
  field: 'logo' | 'favicon',
  file: File,
): Promise<BrandingUploadResult> {
  const allowedMimes = field === 'logo' ? LOGO_MIMES : FAVICON_MIMES
  if (!(allowedMimes as readonly string[]).includes(file.type)) {
    return { ok: false, status: 400, error: `Invalid file type for ${field}. Allowed: ${allowedMimes.join(', ')}` }
  }
  const maxSize = field === 'logo' ? MAX_LOGO_SIZE : MAX_FAVICON_SIZE
  if (file.size > maxSize) {
    const label = field === 'logo' ? 'Logo' : 'Favicon'
    return { ok: false, status: 413, error: `${label} too large. Max ${maxSize / 1024} KB.` }
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const url = `data:${file.type};base64,${Buffer.from(bytes).toString('base64')}`

  await deps.systemOptions.set(BRANDING_KEYS[field], url)
  return { ok: true, url }
}

// Stores the sign-in background's bytes and bumps the version in its URL.
export async function uploadSigninBackground(
  deps: Pick<BrandingDeps, 'systemOptions'>,
  file: File,
): Promise<BrandingUploadResult> {
  if (!(SIGNIN_BACKGROUND_MIMES as readonly string[]).includes(file.type)) {
    return {
      ok: false,
      status: 400,
      error: `Invalid file type for signin_background. Allowed: ${SIGNIN_BACKGROUND_MIMES.join(', ')}`,
    }
  }
  if (file.size > MAX_SIGNIN_BACKGROUND_SIZE) {
    return {
      ok: false,
      status: 413,
      error: `Sign-in background too large. Max ${MAX_SIGNIN_BACKGROUND_SIZE / 1024 / 1024} MB.`,
    }
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const version = Date.now().toString(36)
  await deps.systemOptions.set(
    SIGNIN_BACKGROUND_IMAGE_KEY,
    `data:${file.type};base64,${Buffer.from(bytes).toString('base64')}`,
  )
  await deps.systemOptions.set(BRANDING_KEYS.signin_background_version, version)
  return { ok: true, url: signinBackgroundUrl(version) as string }
}

export type SigninBackgroundImage = { contentType: string; bytes: Uint8Array }

// The stored sign-in background, decoded for the public image route.
export async function readSigninBackground(
  deps: Pick<BrandingDeps, 'systemOptions'>,
): Promise<SigninBackgroundImage | null> {
  const value = await deps.systemOptions.getValue(SIGNIN_BACKGROUND_IMAGE_KEY)
  const match = value?.match(/^data:([^;,]+);base64,(.*)$/s)
  if (!match) return null
  return { contentType: match[1], bytes: new Uint8Array(Buffer.from(match[2], 'base64')) }
}

function signinBackgroundUrl(version: string | undefined): string | null {
  return version ? `${SIGNIN_BACKGROUND_PATH}?v=${encodeURIComponent(version)}` : null
}

export async function setBrandingField(
  deps: Pick<BrandingDeps, 'systemOptions'>,
  field: 'wordmark_text' | 'hide_powered_by' | ThemeField,
  value: string,
): Promise<void> {
  await deps.systemOptions.set(BRANDING_KEYS[field], value)
}

export async function resetBrandingField(
  deps: Pick<BrandingDeps, 'systemOptions'>,
  field: keyof typeof BRANDING_KEYS,
): Promise<void> {
  await deps.systemOptions.delete(BRANDING_KEYS[field])
}

export async function resetBrandingTheme(deps: Pick<BrandingDeps, 'systemOptions'>): Promise<void> {
  for (const field of THEME_KEYS) {
    await deps.systemOptions.delete(BRANDING_KEYS[field])
  }
}

function readThemeMode(value: string | undefined): BrandingThemeMode {
  return value === 'custom' ? 'custom' : 'preset'
}

function readThemePreset(value: string | undefined) {
  return value && isBrandingThemePresetId(value) ? value : 'default'
}

// A stored level that is no longer known falls back to the default look.
function readStyle(map: Map<string, string>): BrandingStyle {
  const style = { ...DEFAULT_BRANDING_STYLE }
  for (const option of BRANDING_STYLE_OPTIONS) {
    const value = map.get(BRANDING_KEYS[`theme_${option}`])
    if (value && isBrandingStyleLevel(option, value)) Object.assign(style, { [option]: value })
  }
  return style
}

function readCustomTheme(map: Map<string, string>) {
  const primaryColor = map.get(BRANDING_KEYS.theme_primary_color)
  const primaryForeground = map.get(BRANDING_KEYS.theme_primary_foreground)
  const canvasColor = map.get(BRANDING_KEYS.theme_canvas_color)
  const sidebarAccentColor = map.get(BRANDING_KEYS.theme_sidebar_accent_color)
  const ringColor = map.get(BRANDING_KEYS.theme_ring_color)
  if (!primaryColor || !primaryForeground || !canvasColor || !sidebarAccentColor || !ringColor) return null
  return {
    primary_color: primaryColor,
    primary_foreground: primaryForeground,
    canvas_color: canvasColor,
    sidebar_accent_color: sidebarAccentColor,
    ring_color: ringColor,
  }
}
