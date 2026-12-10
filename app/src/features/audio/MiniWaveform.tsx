import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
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
  width?: number
  height?: number
  /** Makes the waveform a button that plays and pauses the audio. */
  playable?: boolean
  /** The colour token of the bars that have not been played. */
  color?: `--${string}`
  /** The name of the button, when playable. */
  'aria-label'?: string
  className?: string
}

/** A small static waveform for table rows and lists. */
export function MiniWaveform({
  path,
  width = 84,
  height = 20,
  playable,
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
  const [progress, setProgress] = useState(0)

  const { data: peaks } = useQuery({
    queryKey: ['audio-peaks', path],
    queryFn: ({ signal }) => loadPeaks(path, signal),
    enabled: visible,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  })

  useEffect(() => {
    const element = canvas.current
    if (!element || visible) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisible(true)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [visible])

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
      setProgress(0)
    },
    [path],
  )

  const createPlayer = () => {
    const element = new Audio()
    element.addEventListener('play', () => setPlaying(true))
    element.addEventListener('pause', () => setPlaying(false))
    element.addEventListener('ended', () => setProgress(0))
    element.addEventListener('timeupdate', () => {
      if (element.duration > 0 && !element.ended) {
        setProgress(element.currentTime / element.duration)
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

  const picture = <canvas ref={canvas} aria-hidden style={{ width, height }} className="block" />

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
