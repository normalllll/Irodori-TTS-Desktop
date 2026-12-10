import { Pause16Filled, Play16Filled } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { cn } from '@/components/ui/cn'
import { claimPlayback, releasePlayback } from './playback'
import { formatTime } from './peaks'
import { tokenColor, useThemeName } from './tokens'
import { useAudioFile } from './useAudioUrl'

export interface WaveformRegion {
  /** Seconds. */
  start: number
  end: number
  label: string
  /** A CSS colour, which may use tokens. It covers the bars, so keep it translucent. */
  color: string
}

export interface WaveformProps {
  /** A backend audio route, or `null` while there is nothing to play. */
  path: string | null
  height?: number
  regions?: readonly WaveformRegion[]
  className?: string
}

interface Loaded {
  surfer: WaveSurfer
  regions: RegionsPlugin
  duration: number
}

function colors() {
  return {
    waveColor: tokenColor('--track'),
    progressColor: tokenColor('--accent'),
    cursorColor: tokenColor('--pink'),
  }
}

function regionLabel(label: string): HTMLElement {
  const element = document.createElement('span')
  element.textContent = label
  element.style.cssText =
    'display:inline-block;padding:2px 6px;font:700 11.5px var(--font-sans);' +
    'color:var(--fg-2);white-space:nowrap'
  return element
}

/** A player with the audio's waveform, a play button and the position. */
export function Waveform({ path, height = 84, regions, className }: WaveformProps) {
  const { t } = useTranslation()
  const file = useAudioFile(path)
  const blob = file.data?.blob
  const theme = useThemeName()
  const container = useRef<HTMLDivElement>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [broken, setBroken] = useState(false)

  useEffect(() => {
    if (!blob || !container.current) return
    const plugin = RegionsPlugin.create()
    const surfer = WaveSurfer.create({
      container: container.current,
      height,
      barWidth: 3,
      barGap: 3,
      barRadius: 3,
      cursorWidth: 2,
      normalize: true,
      plugins: [plugin],
      ...colors(),
    })
    surfer.on('ready', (duration) => setLoaded({ surfer, regions: plugin, duration }))
    surfer.on('play', () => {
      claimPlayback(surfer)
      setPlaying(true)
    })
    surfer.on('pause', () => setPlaying(false))
    surfer.on('finish', () => setPlaying(false))
    surfer.on('timeupdate', setTime)
    surfer.on('error', () => setBroken(true))
    // The blob is passed on as it is: fetching its object URL is not allowed by the app's CSP.
    surfer.loadBlob(blob).catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setBroken(true)
    })
    return () => {
      releasePlayback(surfer)
      surfer.destroy()
      setLoaded(null)
      setPlaying(false)
      setTime(0)
      setBroken(false)
    }
  }, [blob, height])

  useEffect(() => {
    loaded?.surfer.setOptions(colors())
  }, [loaded, theme])

  useEffect(() => {
    if (!loaded) return
    loaded.regions.clearRegions()
    for (const region of regions ?? []) {
      loaded.regions.addRegion({
        start: region.start,
        end: region.end,
        color: region.color,
        content: regionLabel(region.label),
        drag: false,
        resize: false,
      })
    }
  }, [loaded, regions])

  const failed = broken || file.isError

  return (
    <div className={cn('flex min-w-0 items-center gap-3', className)}>
      <button
        type="button"
        aria-label={playing ? t('ui.pause') : t('ui.play')}
        disabled={!loaded}
        // A pause while the file is starting rejects `play`; there is nothing to report.
        onClick={() => void loaded?.surfer.playPause().catch(() => {})}
        className="flex size-10 shrink-0 items-center justify-center rounded-pill border-0 bg-pink p-0 text-white enabled:hover:brightness-95 disabled:opacity-50"
      >
        {playing ? <Pause16Filled aria-hidden /> : <Play16Filled aria-hidden />}
      </button>
      <div className="relative min-w-0 flex-1" style={{ height }}>
        <div ref={container} />
        {failed && (
          <p role="alert" className="absolute inset-0 m-0 flex items-center text-xs text-muted">
            {t('ui.audio_failed')}
          </p>
        )}
      </div>
      <span className="shrink-0 font-display text-xs font-semibold whitespace-nowrap text-muted">
        {formatTime(time)} / {formatTime(loaded?.duration ?? 0)}
      </span>
    </div>
  )
}
