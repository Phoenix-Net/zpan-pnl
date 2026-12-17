import { PRO_GATE_KEYS } from '@shared/feature-registry'
import type { BindingState, LicenseFeature } from '@shared/types'

// Features that are thin proxies onto the hosted ZPan Cloud commerce/billing
// service. They cannot work without a bound Cloud account, so they stay gated.
const CLOUD_SERVICE_FEATURES = new Set<LicenseFeature>(['quota_store'])

// Every other gated feature runs entirely on this instance and is unlocked for
// all installs, with or without a license.
export const SELF_HOSTED_FEATURES: LicenseFeature[] = PRO_GATE_KEYS.filter(
  (feature) => !CLOUD_SERVICE_FEATURES.has(feature),
)

export function effectiveFeatures(edition: BindingState['edition']): LicenseFeature[] {
  if (edition === 'business') return [...PRO_GATE_KEYS]
  return [...SELF_HOSTED_FEATURES]
}

export function hasFeature(feature: LicenseFeature, state: BindingState | null): boolean {
  if (SELF_HOSTED_FEATURES.includes(feature)) return true
  return Boolean(feature && state?.bound && state.active && effectiveFeatures(state.edition).includes(feature))
}
