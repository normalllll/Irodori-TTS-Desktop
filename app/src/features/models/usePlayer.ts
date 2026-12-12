import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { showApiError } from '@/api/messages'
import { claimPlayback, releasePlayback } from '@/features/audio/playback'
import { audioQuery } from '@/features/audio/useAudioUrl'

function metadata(element: HTMLAudioElement): Promise<void> {
  if (element.readyState >= HTMLMediaElement.HAVE_METADATA) return Promise.resolve()
  return new Promise((resolve, reject) => {
    element.addEventListener('loadedmetadata', () => resolve(), { once: true })
    element.addEventListener('error', () => reject(element.error), { once: true })
  })
}

/** Plays one backend audio route with a button of the page's own: only one plays at a time. */
export function usePlayer(path: string | null) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(0)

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

  const player = () => {
    if (audio.current) return audio.current
    const element = new Audio()
    element.addEventListener('play', () => setPlaying(true))
    element.addEventListener('pause', () => setPlaying(false))
    element.addEventListener('ended', () => setProgress(0))
    element.addEventListener('timeupdate', () => {
      if (element.duration > 0 && !element.ended)
        setProgress(element.currentTime / element.duration)
    })
    audio.current = element
    return element
  }

  /** Plays from `at`, a fraction of the length, or from where it stopped. */
  const start = async (at?: number) => {
    if (!path) return
    const element = player()
    try {
      const { url } = await client.fetchQuery(audioQuery(client, path))
      if (audio.current !== element) return
      if (element.src !== url) element.src = url
      if (at !== undefined) {
        await metadata(element)
        if (audio.current !== element) return
        element.currentTime = at * element.duration
      }
      claimPlayback(element)
      if (element.paused) await element.play()
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      showApiError(t, t('ui.audio_failed'), error)
    }
  }

  const toggle = async () => {
    const element = audio.current
    if (element && !element.paused) {
      element.pause()
      return
    }
    await start()
  }

  const seek = (at: number) => {
    setProgress(at)
    void start(at)
  }

  return { playing, progress, toggle, seek }
}
