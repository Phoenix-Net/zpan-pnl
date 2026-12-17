import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FitText } from './fit-text'

// jsdom has no layout: give the text a width that scales with its font size.
function layout(textWidthAt1px: number, boxWidth: number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(boxWidth)
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return Math.ceil(textWidthAt1px * Number.parseFloat(this.style.fontSize || '16'))
  })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('FitText', () => {
  it('keeps the full size when the text fits', () => {
    layout(5, 180)
    render(<FitText text="ZPan" />)
    expect(screen.getByText('ZPan').style.fontSize).toBe('18px')
  })

  it('shrinks a long name until it fits on one line', () => {
    layout(12, 180) // 18px → 216 wide; fits at 15px → 180
    render(<FitText text="PhoenixNet Labs Drive" />)
    const el = screen.getByText('PhoenixNet Labs Drive')
    expect(el.style.fontSize).toBe('15px')
    expect(el.className).toContain('whitespace-nowrap')
  })

  it('stops at the minimum and leaves the rest to the ellipsis, with the full name on hover', () => {
    layout(40, 180)
    render(<FitText text="A very long site name indeed" />)
    const el = screen.getByText('A very long site name indeed')
    expect(el.style.fontSize).toBe('12px')
    expect(el.className).toContain('truncate')
    expect(el.title).toBe('A very long site name indeed')
  })
})
