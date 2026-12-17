import { DirType } from '@shared/constants'
import type { StorageObject } from '@shared/types'
import { File, FileCode, FileSpreadsheet, FileText, Folder, Image, Music, Presentation, Video } from 'lucide-react'
import { getPreviewType } from '@/lib/file-types'

const sizeMap = {
  sm: 'h-4 w-4',
  lg: 'h-12 w-12',
} as const

interface FileIconProps {
  item: StorageObject
  size?: 'sm' | 'lg'
}

function getExtension(filename: string): string {
  const lastDot = filename.lastIndexOf('.')
  if (lastDot <= 0) return ''
  return filename.slice(lastDot + 1).toLowerCase()
}

export function FileIcon({ item, size = 'sm' }: FileIconProps) {
  // `zpan-file-icon` + `data-kind` let the branding "file icons: theme color" style
  // recolor every icon from the theme (see globals.css); the classes below are the
  // default, colorful look by type.
  const cls = `zpan-file-icon ${sizeMap[size]}`

  if (item.dirtype !== DirType.FILE) {
    return <Folder data-kind="folder" className={`${cls} text-blue-500`} />
  }

  const previewType = getPreviewType(item.name, item.type)
  switch (previewType) {
    case 'image':
      return <Image data-kind="file" className={`${cls} text-green-500`} />
    case 'video':
      return <Video data-kind="file" className={`${cls} text-purple-500`} />
    case 'audio':
      return <Music data-kind="file" className={`${cls} text-pink-500`} />
    case 'office': {
      const ext = getExtension(item.name)
      if (ext === 'xls' || ext === 'xlsx')
        return <FileSpreadsheet data-kind="file" className={`${cls} text-emerald-600`} />
      if (ext === 'ppt' || ext === 'pptx') return <Presentation data-kind="file" className={`${cls} text-orange-600`} />
      return <FileText data-kind="file" className={`${cls} text-blue-600`} />
    }
    case 'pdf':
    case 'text':
    case 'markdown':
      return <FileText data-kind="file" className={`${cls} text-red-500`} />
    case 'code':
      return <FileCode data-kind="file" className={`${cls} text-yellow-600`} />
    default:
      return <File data-kind="file" className={`${cls} text-muted-foreground`} />
  }
}
