import { DirType } from '@shared/constants'
import type { StorageObject } from '@shared/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createShare } from '@/lib/api'
import { ShareDialog } from './share-dialog'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key}:${Object.values(values).join('/')}` : key),
  }),
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('@/hooks/use-clipboard', () => ({
  useClipboard: () => ({ copy: vi.fn() }),
}))

vi.mock('@/lib/api', () => ({
  createShare: vi.fn(),
}))

const item: StorageObject = {
  id: 'matter-1',
  orgId: 'org-1',
  alias: '',
  name: 'release-notes.pdf',
  type: 'application/pdf',
  size: 1024,
  dirtype: DirType.FILE,
  parent: '',
  object: 'release-notes.pdf',
  storageId: 'storage-1',
  status: 'active',
  trashedAt: null,
  createdAt: '2026-07-23T00:00:00.000Z',
  updatedAt: '2026-07-23T00:00:00.000Z',
}

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

afterAll(() => {
  vi.unstubAllGlobals()
})

function renderDialog(target: StorageObject = item) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ShareDialog open item={target} onOpenChange={vi.fn()} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.mocked(createShare).mockResolvedValue({
    token: 'sShareTok001',
    kind: 'landing',
    urls: { landing: '/s/sShareTok001' },
    expiresAt: null,
    downloadLimit: null,
    private: false,
    uploadAccess: 'none',
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ShareDialog privacy selection', () => {
  it('sends private when the owner enables it for a landing share', async () => {
    renderDialog()

    fireEvent.click(screen.getByRole('switch', { name: 'share.private' }))
    fireEvent.click(screen.getByRole('button', { name: 'share.createButton' }))

    await waitFor(() =>
      expect(createShare).toHaveBeenCalledWith(
        expect.objectContaining({
          matterId: 'matter-1',
          kind: 'landing',
          private: true,
        }),
        expect.anything(),
      ),
    )
  })

  it('omits private unless the owner enables the control', async () => {
    renderDialog()

    fireEvent.click(screen.getByRole('button', { name: 'share.createButton' }))

    await waitFor(() => expect(createShare).toHaveBeenCalled())
    expect(vi.mocked(createShare).mock.calls[0]?.[0]).not.toHaveProperty('private')
  })
})

describe('ShareDialog upload access [spec: shares/upload-dialog]', () => {
  const folder: StorageObject = { ...item, id: 'folder-1', name: 'Inbox', type: 'folder', dirtype: DirType.USER_FOLDER }

  it('creates a folder share that accepts uploads from signed-in users once the owner turns it on', async () => {
    renderDialog(folder)

    fireEvent.click(screen.getByRole('switch', { name: 'share.uploads' }))
    expect(screen.getByText('share.uploadsWho')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'share.createButton' }))

    await waitFor(() =>
      expect(createShare).toHaveBeenCalledWith(
        expect.objectContaining({ matterId: 'folder-1', kind: 'landing', uploadAccess: 'signed_in' }),
        expect.anything(),
      ),
    )
  })

  it('leaves uploads off by default', async () => {
    renderDialog(folder)

    fireEvent.click(screen.getByRole('button', { name: 'share.createButton' }))

    await waitFor(() => expect(createShare).toHaveBeenCalled())
    expect(vi.mocked(createShare).mock.calls[0]?.[0]).not.toHaveProperty('uploadAccess')
  })

  it('offers no upload option when sharing a file', () => {
    renderDialog(item)
    expect(screen.queryByRole('switch', { name: 'share.uploads' })).toBeNull()
  })
})
