import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type PointerEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import { showApiError } from '@/api/messages'
import { cn } from '@/components/ui/cn'
import { claimPlayback, releasePlayback } from './playback'
import { reducePeaks } from './peaks'
import { tokenColor, useThemeName } from './tokens'
import { audioQuery } from './useAudioUrl'

/** Peaks are kept at this resolution and reduced again to the width they are drawn at. */
const KEPT_PEAKS = 256
const BAR = 2
const GAP = 2

async function loadPeaks(path: string, signal: AbortSignal): Promise<Float32Array> {
  const blob = await api.blob(path, signal)
  // Peaks do not need the file's own sample rate.
  const context = new OfflineAudioContext(1, 1, 8000)
  const audio = await context.decodeAudioData(await blob.arrayBuffer())
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i))
  return Float32Array.from(reducePeaks(channels, KEPT_PEAKS))
}

function draw(
  canvas: HTMLCanvasElement,
  peaks: Float32Array,
  width: number,
  height: number,
  progress: number,
  color: string,
) {
  const context = canvas.getContext('2d')
  if (!context) return
  const ratio = window.devicePixelRatio || 1
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  context.scale(ratio, ratio)

  const values = reducePeaks([peaks], Math.floor((width + GAP) / (BAR + GAP)))
  const loudest = Math.max(...values) || 1
  const played = tokenColor('--accent-deep')
  const rest = tokenColor(color)
  values.forEach((value, index) => {
    const bar = Math.max(BAR, (value / loudest) * height)
    context.fillStyle = index < progress * values.length ? played : rest
    context.beginPath()
    context.roundRect(index * (BAR + GAP), (height - bar) / 2, BAR, bar, BAR / 2)
    context.fill()
  })
}

export interface MiniWaveformProps {
  /** A backend audio route. */
  path: string
  /** The outline, when the caller has it (`null` while it is coming): the audio is then only
   * downloaded to be played. Without it, the audio is downloaded and measured. */
  peaks?: Float32Array | null
  width?: number
  height?: number
  /** Makes the waveform a button that plays and pauses the audio. */
  playable?: boolean
  /** How much has been played, from 0 to 1, when a player of the caller's own plays the audio. */
  progress?: number
  /** Makes the waveform a slider that moves that player to a fraction of the length. */
  onSeek?: (at: number) => void
  /** The colour token of the bars that have not been played. */
  color?: `--${string}`
  /** The name of the button, when playable. */
  'aria-label'?: string
  className?: string
}

/** A small static waveform for table rows and lists. */
export function MiniWaveform({
  path,
  peaks: given,
  width = 84,
  height = 20,
  playable,
  progress: shown,
  onSeek,
  color = '--track-strong',
  className,
  ...props
}: MiniWaveformProps) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const theme = useThemeName()
  const canvas = useRef<HTMLCanvasElement>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  // Rows outside the view are not downloaded until they are scrolled to.
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const [playing, setPlaying] = useState(false)
  const [played, setPlayed] = useState(0)
  const progress = shown ?? played

  const measured = useQuery({
    queryKey: ['audio-peaks', path],
    queryFn: ({ signal }) => loadPeaks(path, signal),
    enabled: visible && given === undefined,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  })
  const peaks = given === undefined ? measured.data : given

  useEffect(() => {
    const element = canvas.current
    if (!element || visible || given !== undefined) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisible(true)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [visible, given])

  useEffect(() => {
    if (canvas.current && peaks) draw(canvas.current, peaks, width, height, progress, color)
  }, [peaks, width, height, progress, color, theme])

  useEffect(
    () => () => {
      const element = audio.current
      if (!element) return
      element.pause()
      releasePlayback(element)
      audio.current = null
      setPlaying(false)
      setPlayed(0)
    },
    [path],
  )

  const createPlayer = () => {
    const element = new Audio()
    element.addEventListener('play', () => setPlaying(true))
    element.addEventListener('pause', () => setPlaying(false))
    element.addEventListener('ended', () => setPlayed(0))
    element.addEventListener('timeupdate', () => {
      if (element.duration > 0 && !element.ended) {
        setPlayed(element.currentTime / element.duration)
      }
    })
    return element
  }

  const toggle = async () => {
    const element = (audio.current ??= createPlayer())
    if (!element.paused) {
      element.pause()
      return
    }
    try {
      const { url } = await client.fetchQuery(audioQuery(client, path))
      // The row may be gone, or show another file, by the time the download ends.
      if (audio.current !== element) return
      if (element.src !== url) element.src = url
      claimPlayback(element)
      await element.play()
    } catch (error) {
      // A pause while the file is starting rejects `play`.
      if (error instanceof DOMException && error.name === 'AbortError') return
      showApiError(t, t('ui.audio_failed'), error)
    }
  }

  const picture = (
    <span className="relative block" style={{ width, height }}>
      <canvas ref={canvas} aria-hidden style={{ width, height }} className="block" />
      {!peaks && (
        // The outline is still being read: a faint baseline where it will be drawn.
        <span
          aria-hidden
          className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-fill-strong motion-safe:animate-pulse"
        />
      )}
    </span>
  )

  if (onSeek) {
    const seekTo = (event: PointerEvent<HTMLSpanElement>) => {
      const box = event.currentTarget.getBoundingClientRect()
      onSeek(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)))
    }
    const step = 0.05
    const keys: Record<string, number> = {
      ArrowLeft: progress - step,
      ArrowDown: progress - step,
      ArrowRight: progress + step,
      ArrowUp: progress + step,
      Home: 0,
    }
    const percent = Math.round(progress * 100)
    return (
      <span
        role="slider"
        tabIndex={0}
        aria-label={props['aria-label'] ?? t('ui.position')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}%`}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          seekTo(event)
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) seekTo(event)
        }}
        onKeyDown={(event) => {
          const at = keys[event.key]
          if (at === undefined) return
          event.preventDefault()
          onSeek(Math.min(1, Math.max(0, at)))
        }}
        className={cn('inline-flex shrink-0 cursor-pointer touch-none rounded-tag', className)}
      >
        {picture}
      </span>
    )
  }

  if (!playable) return <span className={cn('inline-flex shrink-0', className)}>{picture}</span>
  return (
    <button
      type="button"
      aria-label={props['aria-label'] ?? t('ui.play')}
      aria-pressed={playing}
      onClick={() => void toggle()}
      className={cn('inline-flex shrink-0 rounded-tag border-0 bg-transparent p-0', className)}
    >
      {picture}
    </button>
  )
}
