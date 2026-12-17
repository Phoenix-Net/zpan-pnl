import { describe, expect, it } from 'vitest'
import { PRO_GATE_KEYS } from '../../shared/feature-registry'
import type { BindingState } from '../../shared/types'
import { hasFeature } from './licensing'

describe('hasFeature', () => {
  it('grants all gates for an active Business binding', () => {
    const state: BindingState = { bound: true, active: true, edition: 'business' }
    expect(hasFeature('quota_store', state)).toBe(true)
    expect(hasFeature('site_announcements', state)).toBe(true)
    expect(hasFeature('white_label', state)).toBe(true)
    expect(hasFeature('analytics', state)).toBe(true)
  })

  it('grants every self-hosted gate without a license', () => {
    for (const state of [null, { bound: false }, { bound: true, active: false }] as (BindingState | null)[]) {
      for (const feature of PRO_GATE_KEYS.filter((f) => f !== 'quota_store')) {
        expect(hasFeature(feature, state)).toBe(true)
      }
    }
  })

  it('keeps the Cloud Store gate behind an active Business binding', () => {
    expect(hasFeature('quota_store', null)).toBe(false)
    expect(hasFeature('quota_store', { bound: false })).toBe(false)
    expect(hasFeature('quota_store', { bound: true, active: true, edition: 'pro' })).toBe(false)
  })
})
