import { MediaPlayer, MediaProvider } from '@vidstack/react'
import { DefaultAudioLayout, defaultLayoutIcons } from '@vidstack/react/player/layouts/default'
import { AlertCircle, Download, Music } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { previewSource } from '@/components/preview/file-preview-content'
import { mimeFromExt } from '@/components/preview/media-preview'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { getObject } from '@/lib/api'
import { formatSize } from '@/lib/format'
import { cn } from '@/lib/utils'
import { toPreviewFile } from './music-player-model'
import { type MusicTrack, useMusicPlayer } from './music-player-provider'

function TrackCover({ track, large }: { track: MusicTrack; large?: boolean }) {
  const size = large ? 'size-14' : 'size-8'

  if (track.coverUrl) {
    return <img src={track.coverUrl} alt="" className={cn(size, 'shrink-0 rounded-md object-cover')} />
  }

  return (
    <div
      className={cn(
        size,
        'flex shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground',
        large && 'bg-primary/10 text-primary',
      )}
    >
      <Music className={large ? 'size-6' : 'size-4'} />
    </div>
  )
}

function TrackButton({
  track,
  active,
  selected,
  onSelect,
  onPlay,
}: {
  track: MusicTrack
  active: boolean
  selected: boolean
  onSelect: (track: MusicTrack) => void
  onPlay: (track: MusicTrack) => void
}) {
  return (
    <button
      type="button"
      className={cn(
        'relative flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 pl-3 text-left text-sm outline-none transition-colors hover:bg-accent/70 focus-visible:bg-accent',
        active && 'bg-primary/10 text-foreground',
        selected && !active && 'bg-accent text-accent-foreground',
      )}
      onClick={() => onSelect(track)}
      onDoubleClick={() => onPlay(track)}
    >
      {active && <span className="absolute top-1.5 bottom-1.5 left-1 w-0.5 rounded-full bg-primary" />}
      <TrackCover track={track} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{track.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {[track.artist, track.album, formatSize(track.size)].filter(Boolean).join(' · ')}
        </span>
      </span>
    </button>
  )
}

/**
 * Reports a track the browser cannot play. Vidstack lists the URL as a <source>; when
 * the browser rejects it (an unsupported or undecodable format, such as Apple Lossless
 * in an .m4a outside Safari) the error fires on that <source> and does not bubble, so
 * the player's own onError never sees it. A capture listener here does.
 */
function PlaybackFailureWatch({ onFailure, children }: { onFailure: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const onFailureRef = useRef(onFailure)
  onFailureRef.current = onFailure

  useEffect(() => {
    const container = ref.current
    if (!container) return
    const onSourceError = (event: Event) => {
      if (event.target instanceof HTMLSourceElement) onFailureRef.current()
    }
    container.addEventListener('error', onSourceError, true)
    return () => container.removeEventListener('error', onSourceError, true)
  }, [])

  return <div ref={ref}>{children}</div>
}

function PlaybackUnavailable({ track }: { track: MusicTrack }) {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex gap-3 rounded-md border bg-background p-3">
      <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="space-y-1">
          <p className="text-sm font-medium">{t('music.cantPlay')}</p>
          <p className="text-xs text-muted-foreground">{t('music.cantPlayHint')}</p>
        </div>
        <Button asChild size="sm" variant="outline">
          <a href={track.downloadUrl} download={track.name} target="_blank" rel="noopener noreferrer">
            <Download className="mr-2 size-4" />
            {t('music.download')}
          </a>
        </Button>
      </div>
    </div>
  )
}

export function MusicPlayerButton() {
  const { t } = useTranslation()
  const menuContainerId = useId()
  const player = useMusicPlayer()
  const tracks = player.playlist

  async function handlePlay(track: MusicTrack) {
    try {
      const item = await getObject(track.id)
      player.play({ ...track, ...toPreviewFile(item) })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('music.playFailed'))
    }
  }

  const currentTrack = player.currentTrack
  const selectedTrack = player.selectedTrack
  // Keyed by source, so playing the track again (a fresh link) tries once more.
  const currentSrc = currentTrack ? previewSource(currentTrack) : null
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const playbackFailed = currentSrc !== null && failedSrc === currentSrc

  return (
    <Popover open={player.open} onOpenChange={player.setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative h-8 w-8" aria-label={t('music.player')}>
          <Music className="h-4 w-4" />
          {currentTrack && <span className="absolute right-1.5 bottom-1.5 size-1.5 rounded-full bg-primary" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        forceMount
        align="end"
        collisionPadding={8}
        data-testid="music-player-panel"
        className="w-[min(26rem,calc(100vw-1rem))] p-0 data-[state=closed]:hidden"
      >
        <div className="border-b px-3 py-2">
          <p className="text-sm font-semibold">{t('music.player')}</p>
        </div>
        <div className="bg-muted/30 px-3 py-3">
          {currentTrack ? (
            <div className="space-y-3">
              <div className="flex min-w-0 items-center gap-3">
                <TrackCover track={currentTrack} large />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{currentTrack.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {currentTrack.artist ?? t('music.unknownArtist')}
                  </p>
                  {currentTrack.album && <p className="truncate text-xs text-muted-foreground">{currentTrack.album}</p>}
                </div>
              </div>
              {playbackFailed ? (
                <PlaybackUnavailable track={currentTrack} />
              ) : (
                <PlaybackFailureWatch onFailure={() => setFailedSrc(currentSrc)}>
                  <MediaPlayer
                    title={currentTrack.name}
                    artist={currentTrack.artist}
                    artwork={currentTrack.coverUrl ? [{ src: currentTrack.coverUrl }] : null}
                    src={{
                      src: previewSource(currentTrack),
                      type: mimeFromExt(currentTrack.name, 'audio') as 'audio/mpeg',
                    }}
                    viewType="audio"
                    autoPlay
                    crossOrigin
                    onError={() => setFailedSrc(currentSrc)}
                    className="w-full [--audio-bg:transparent] [--audio-border:0] [--audio-border-radius:0] [--audio-filter:none]"
                  >
                    <MediaProvider />
                    <DefaultAudioLayout
                      icons={defaultLayoutIcons}
                      menuContainer={`#${menuContainerId}`}
                      noModal
                      // The panel's header already names the track; the bar keeps its room for the controls.
                      slots={{ title: null, chapterTitle: null }}
                    />
                  </MediaPlayer>
                </PlaybackFailureWatch>
              )}
              <div id={menuContainerId} className="zpan-music-menus" />
            </div>
          ) : (
            <div className="rounded-md border border-dashed bg-background px-3 py-5 text-center text-sm text-muted-foreground">
              {t('music.emptyHint')}
            </div>
          )}
        </div>
        <div className="border-t">
          <div className="flex items-center justify-between px-3 py-1.5">
            <p className="text-xs font-medium text-muted-foreground">{t('music.queue')}</p>
            <p className="text-xs tabular-nums text-muted-foreground">{tracks.length}</p>
          </div>
          <div className="max-h-52 overflow-y-auto px-1 pb-1">
            {tracks.length > 0 ? (
              tracks.map((track) => (
                <TrackButton
                  key={track.id}
                  track={track}
                  active={track.id === currentTrack?.id}
                  selected={track.id === selectedTrack?.id}
                  onSelect={player.select}
                  onPlay={handlePlay}
                />
              ))
            ) : (
              <p className="px-3 py-5 text-center text-sm text-muted-foreground">{t('music.queueEmpty')}</p>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
