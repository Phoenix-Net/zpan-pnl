import type { ShareView } from '@shared/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { uploadObjectSlices } from '@/components/upload/multipart-upload'
import type { UploadRunnerContext } from '@/components/upload/upload-queue'
import { ApiError, abortShareUpload, completeShareUpload, createShareUpload, getShareReadme } from '@/lib/api'
import { useSession } from '@/lib/auth-client'
import { ShareLanding, uploadToShare } from './share-landing'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params,
    children,
    ...props
  }: {
    to: string
    params: { username: string }
    children: React.ReactNode
  }) => (
    <a href={to.replace('$username', params.username)} {...props}>
      {children}
    </a>
  ),
}))

vi.mock('@/lib/auth-client', () => ({
  useSession: vi.fn(),
}))

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getShareReadme: vi.fn(),
  createShareUpload: vi.fn(),
  completeShareUpload: vi.fn(),
  abortShareUpload: vi.fn(),
}))

vi.mock('@/components/upload/multipart-upload', () => ({
  uploadObjectSlices: vi.fn(),
}))

vi.mock('@/components/files/file-manager', () => ({
  FileManager: ({ capabilities }: { capabilities?: { upload?: boolean } }) => (
    <div>{capabilities?.upload ? 'folder-browser-upload' : 'folder-browser'}</div>
  ),
}))

vi.mock('./file-preview', () => ({
  FilePreview: () => <div>file-preview</div>,
}))

vi.mock('./save-to-drive-dialog', () => ({
  SaveToDriveDialog: ({ open }: { open: boolean }) => (open ? <div>save-dialog</div> : null),
}))

const share: ShareView = {
  token: 'sShareTok001',
  kind: 'landing',
  status: 'active',
  expiresAt: null,
  downloadLimit: null,
  matter: { name: 'roadmap.pdf', type: 'application/pdf', size: 1024, isFolder: false },
  creatorName: 'Alice',
  creatorUsername: 'alice',
  requiresPassword: false,
  expired: false,
  exhausted: false,
  accessibleByUser: false,
  downloads: 12,
  views: 20,
  rootRef: 'root-ref',
  uploadAccess: 'none',
  canUpload: false,
}

const folderShare: ShareView = {
  ...share,
  matter: { name: 'Docs', type: 'folder', size: 0, isFolder: true },
}

const notFoundError = new ApiError(404, {
  error: {
    code: 404,
    message: 'README.md not found',
    status: 'NOT_FOUND',
  },
})

beforeEach(() => {
  vi.mocked(useSession).mockReturnValue({ data: null } as ReturnType<typeof useSession>)
  vi.mocked(getShareReadme).mockResolvedValue({ content: '# Folder guide\n\nWelcome.' })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('public share landing', () => {
  function renderLanding(value: ShareView = share) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={queryClient}>
        <ShareLanding token={value.token} share={value} />
      </QueryClientProvider>,
    )
  }

  it('links the creator profile and shows download for an anonymous visitor', () => {
    renderLanding()

    expect(screen.getAllByRole('link', { name: 'Alice' })[0].getAttribute('href')).toBe('/u/alice')
    expect(screen.getByRole('link', { name: /share.downloadFile/ }).getAttribute('href')).toContain(
      '/api/shares/sShareTok001/objects/root-ref',
    )
    expect(screen.queryByRole('button', { name: /share.saveToDrive/ })).toBeNull()
  })

  it('does not invent a profile URL when the creator has no username', () => {
    renderLanding({ ...share, creatorUsername: null })

    expect(screen.queryByRole('link', { name: 'Alice' })).toBeNull()
    expect(screen.getAllByText('Alice')).toHaveLength(2)
  })

  it('preserves Save to Drive for signed-in visitors', () => {
    vi.mocked(useSession).mockReturnValue({ data: { user: { id: 'user-1' } } } as ReturnType<typeof useSession>)
    renderLanding()

    fireEvent.click(screen.getByRole('button', { name: /share.saveToDrive/ }))
    expect(screen.getByText('save-dialog')).toBeTruthy()
  })

  it('replaces share information with the rendered root README for folders', async () => {
    renderLanding(folderShare)

    expect(await screen.findByRole('heading', { name: 'Folder guide' })).toBeTruthy()
    expect(screen.getByText('Welcome.')).toBeTruthy()
    expect(screen.queryByText('share.information')).toBeNull()
    expect(getShareReadme).toHaveBeenCalledWith('sShareTok001')
  })

  it('hides the README region from other visitors when the folder has no README', async () => {
    vi.mocked(getShareReadme).mockRejectedValue(notFoundError)
    renderLanding(folderShare)

    await waitFor(() => expect(getShareReadme).toHaveBeenCalledWith('sShareTok001'))
    expect(screen.queryByRole('heading', { name: 'README.md' })).toBeNull()
    expect(screen.queryByText('share.readmeOwnerHint')).toBeNull()
  })

  it('prompts the creator to add a README when the folder has none', async () => {
    vi.mocked(useSession).mockReturnValue({
      data: { user: { id: 'creator-1' } },
    } as ReturnType<typeof useSession>)
    vi.mocked(getShareReadme).mockRejectedValue(notFoundError)

    renderLanding({ ...folderShare, creatorId: 'creator-1' })

    expect(await screen.findByText('share.readmeOwnerHint')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'README.md' })).toBeTruthy()
  })
})

describe('uploads through a share', () => {
  function renderLanding(value: ShareView) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={queryClient}>
        <ShareLanding token={value.token} share={value} />
      </QueryClientProvider>,
    )
  }

  const folderShare: ShareView = {
    ...share,
    matter: { name: 'Docs', type: 'folder', size: 0, isFolder: true },
  }

  it('enables uploading in the folder browser when the viewer may upload', () => {
    renderLanding({ ...folderShare, uploadAccess: 'anyone', canUpload: true })

    expect(screen.getByText('folder-browser-upload')).toBeTruthy()
    expect(screen.getByText('share.uploadsAccepted')).toBeTruthy()
  })

  it('asks a guest for an optional name and remembers it', () => {
    localStorage.removeItem('zpan.share.guest-name')
    const { unmount } = renderLanding({ ...folderShare, uploadAccess: 'anyone', canUpload: true })

    const input = screen.getByLabelText('share.guestName') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Alice' } })
    expect(localStorage.getItem('zpan.share.guest-name')).toBe('Alice')
    unmount()

    renderLanding({ ...folderShare, uploadAccess: 'anyone', canUpload: true })
    expect((screen.getByLabelText('share.guestName') as HTMLInputElement).value).toBe('Alice')
    localStorage.removeItem('zpan.share.guest-name')
  })

  it('does not ask a signed-in uploader for a name', () => {
    vi.mocked(useSession).mockReturnValue({ data: { user: { id: 'user-9' } } } as ReturnType<typeof useSession>)
    renderLanding({ ...folderShare, uploadAccess: 'anyone', canUpload: true })

    expect(screen.queryByLabelText('share.guestName')).toBeNull()
  })

  it('offers sign-in to an anonymous visitor of a signed-in-only share', () => {
    renderLanding({ ...folderShare, uploadAccess: 'signed_in', canUpload: false })

    expect(screen.getByText('folder-browser')).toBeTruthy()
    expect(screen.getByRole('link', { name: /share.uploadSignIn/ }).getAttribute('href')).toBe(
      '/sign-in?redirect=%2Fs%2FsShareTok001',
    )
  })

  it('shows nothing about uploads when the share does not accept them', () => {
    renderLanding(folderShare)

    expect(screen.queryByText('share.uploadsAccepted')).toBeNull()
    expect(screen.queryByRole('link', { name: /share.uploadSignIn/ })).toBeNull()
  })

  it('starts, uploads and completes a file through the share token', async () => {
    const upload = { sessionId: 'sess-1' } as Awaited<ReturnType<typeof createShareUpload>>['upload']
    vi.mocked(createShareUpload).mockResolvedValue({ id: 'obj-1', name: 'a.txt', upload })
    vi.mocked(uploadObjectSlices).mockResolvedValue([{ partNumber: 1, etag: 'e1' }])
    vi.mocked(completeShareUpload).mockResolvedValue({ name: 'a.txt', size: 3, type: 'text/plain' })
    const cleanups: Array<() => Promise<void>> = []
    const ctx: UploadRunnerContext = {
      signal: new AbortController().signal,
      onProgress: vi.fn(),
      setStatus: vi.fn(),
      registerCleanup: (fn) => cleanups.push(fn),
    }
    const file = new File(['abc'], 'a.txt', { type: 'text/plain' })

    await uploadToShare('sShareTok001', 'photos', file, ctx, '  Alice ')

    expect(createShareUpload).toHaveBeenCalledWith('sShareTok001', {
      name: 'a.txt',
      type: 'text/plain',
      size: 3,
      parent: 'photos',
      guestName: 'Alice',
    })
    expect(completeShareUpload).toHaveBeenCalledWith('sShareTok001', 'obj-1', 'sess-1', [{ partNumber: 1, etag: 'e1' }])
    await cleanups[0]?.()
    expect(abortShareUpload).toHaveBeenCalledWith('sShareTok001', 'obj-1', 'sess-1')
  })

  it('stops before uploading bytes once cancelled', async () => {
    const upload = { sessionId: 'sess-2' } as Awaited<ReturnType<typeof createShareUpload>>['upload']
    vi.mocked(createShareUpload).mockResolvedValue({ id: 'obj-2', name: 'b.txt', upload })
    const controller = new AbortController()
    controller.abort()
    const ctx: UploadRunnerContext = {
      signal: controller.signal,
      onProgress: vi.fn(),
      setStatus: vi.fn(),
      registerCleanup: vi.fn(),
    }

    await expect(uploadToShare('sShareTok001', '', new File(['x'], 'b.txt'), ctx)).rejects.toThrow('Upload cancelled')
    expect(uploadObjectSlices).not.toHaveBeenCalled()
  })
})
