import { DirType } from '@shared/constants'
import type { StorageObject } from '@shared/types'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { FileIcon } from './file-icon'

afterEach(cleanup)

const item = (name: string, dirtype: number) => ({ name, type: '', dirtype }) as unknown as StorageObject

function iconOf(name: string, dirtype: number = DirType.FILE) {
  const { container } = render(<FileIcon item={item(name, dirtype)} />)
  return container.querySelector('svg') as SVGElement
}

describe('FileIcon [spec: branding/file-icons]', () => {
  it('marks every icon so the theme-color style can recolor it, folders apart from files', () => {
    const folder = iconOf('Photos', DirType.USER_FOLDER)
    expect(folder.classList.contains('zpan-file-icon')).toBe(true)
    expect(folder.getAttribute('data-kind')).toBe('folder')

    for (const name of ['a.png', 'b.mp4', 'c.m4a', 'd.xlsx', 'e.pdf', 'f.ts', 'g.bin']) {
      const icon = iconOf(name)
      expect(icon.classList.contains('zpan-file-icon')).toBe(true)
      expect(icon.getAttribute('data-kind')).toBe('file')
    }
  })

  it('keeps the colorful look by type by default', () => {
    expect(iconOf('Photos', DirType.USER_FOLDER).classList.contains('text-blue-500')).toBe(true)
    expect(iconOf('a.png').classList.contains('text-green-500')).toBe(true)
    expect(iconOf('c.m4a').classList.contains('text-pink-500')).toBe(true)
  })
})
