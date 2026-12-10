import { Pause16Filled, Play16Filled } from '@fluentui/react-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { showApiError } from '@/api/messages'
import { cn } from '@/components/ui/cn'
import { claimPlayback, releasePlayback } from '@/features/audio/playback'
import { audioQuery } from '@/features/audio/useAudioUrl'

/** A small round-cornered button that plays and pauses one backend audio file. */
export function PlayButton({
  path,
  label,
  className,
}: {
  path: string
  label: string
  className?: string
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)

  useEffect(
    () => () => {
      const element = audio.current
      if (!element) return
      element.pause()
      releasePlayback(element)
      audio.current = null
      setPlaying(false)
    },
    [path],
  )

  const createPlayer = () => {
    const element = new Audio()
    element.addEventListener('play', () => setPlaying(true))
    element.addEventListener('pause', () => setPlaying(false))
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

  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={playing}
      onClick={() => void toggle()}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-control-sm border-0 p-0 text-fg hover:brightness-95',
        className,
      )}
    >
      {playing ? (
        <Pause16Filled aria-hidden className="size-3" />
      ) : (
        <Play16Filled aria-hidden className="size-3" />
      )}
    </button>
  )
}
