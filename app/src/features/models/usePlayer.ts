import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { showApiError } from '@/api/messages'
import { claimPlayback, releasePlayback } from '@/features/audio/playback'
import { audioQuery } from '@/features/audio/useAudioUrl'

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

  const toggle = async () => {
    if (!path) return
    if (!audio.current) {
      const element = new Audio()
      element.addEventListener('play', () => setPlaying(true))
      element.addEventListener('pause', () => setPlaying(false))
      element.addEventListener('ended', () => setProgress(0))
      element.addEventListener('timeupdate', () => {
        if (element.duration > 0 && !element.ended)
          setProgress(element.currentTime / element.duration)
      })
      audio.current = element
    }
    const element = audio.current
    if (!element.paused) {
      element.pause()
      return
    }
    try {
      const { url } = await client.fetchQuery(audioQuery(client, path))
      if (audio.current !== element) return
      if (element.src !== url) element.src = url
      claimPlayback(element)
      await element.play()
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      showApiError(t, t('ui.audio_failed'), error)
    }
  }

  return { playing, progress, toggle }
}
