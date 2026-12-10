import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { generationApi, type GenerationSettings } from '@/api/generation'
import { showApiError } from '@/api/messages'
import {
  DEFAULT_SETTINGS,
  defaultMode,
  effectiveSettings,
  restoreStash,
  type SourceMode,
} from './settings'
import { useGenerateStore } from './store'

export const KEYS = {
  voices: ['generation', 'voices'] as const,
  history: ['generation', 'history'] as const,
  parameters: (voiceId: string) => ['generation', 'parameters', voiceId] as const,
}

/** How long after the last change the settings are written. */
const SAVE_DELAY = 500

export function useVoices() {
  return useQuery({ queryKey: KEYS.voices, queryFn: ({ signal }) => generationApi.voices(signal) })
}

export function useHistory() {
  return useQuery({
    queryKey: KEYS.history,
    queryFn: ({ signal }) => generationApi.history(signal),
  })
}

interface Pending {
  timer: ReturnType<typeof setTimeout>
  write: () => void
}

const pending = new Map<string, Pending>()

/** Writes the settings still waiting for their delay. */
export function flushSaves(): void {
  for (const { timer, write } of [...pending.values()]) {
    clearTimeout(timer)
    write()
  }
}

function scheduleSave(
  voiceId: string,
  settings: GenerationSettings,
  onError: (error: unknown) => void,
): void {
  const previous = pending.get(voiceId)
  if (previous) clearTimeout(previous.timer)
  const write = () => {
    pending.delete(voiceId)
    generationApi.saveParameters(voiceId, settings).catch(onError)
  }
  pending.set(voiceId, { write, timer: setTimeout(write, SAVE_DELAY) })
}

/**
 * A voice's settings: the saved ones, with the source that is not in use kept beside them. The
 * backend is only given the one in use, as it takes no request with both.
 */
export function parametersQuery(voiceId: string) {
  return {
    queryKey: KEYS.parameters(voiceId),
    queryFn: async ({ signal }: { signal?: AbortSignal }) => {
      const saved = await generationApi.parameters(voiceId, signal)
      const { modes, stashes } = useGenerateStore.getState()
      return restoreStash(saved, modes[voiceId] ?? defaultMode(saved), stashes[voiceId])
    },
    // The page is the only writer while it is open.
    staleTime: Infinity,
  }
}

/** A voice's settings as last edited, else as loaded. */
export function currentSettings(
  client: QueryClient,
  voiceId: string,
): GenerationSettings | undefined {
  return (
    useGenerateStore.getState().drafts[voiceId] ??
    client.getQueryData<GenerationSettings>(KEYS.parameters(voiceId))
  )
}

/** Changes a voice's settings at once and writes them back after a pause. */
export function writeSettings(
  client: QueryClient,
  voiceId: string,
  settings: GenerationSettings,
  mode: SourceMode,
  onError: (error: unknown) => void,
): void {
  client.setQueryData(KEYS.parameters(voiceId), settings)
  useGenerateStore.setState(({ drafts, stashes }) => ({
    drafts: { ...drafts, [voiceId]: settings },
    stashes: {
      ...stashes,
      [voiceId]: { voice_caption: settings.voice_caption, references: settings.references },
    },
  }))
  scheduleSave(voiceId, effectiveSettings(settings, mode), onError)
}

export function useVoiceSettings(voiceId: string) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const query = useQuery(parametersQuery(voiceId))
  const stored = useGenerateStore((state) => state.modes[voiceId])
  const draft = useGenerateStore((state) => state.drafts[voiceId])
  const settings = draft ?? query.data ?? DEFAULT_SETTINGS
  const mode = stored ?? defaultMode(settings)

  useEffect(() => flushSaves, [])

  const onError = useCallback(
    (error: unknown) => showApiError(t, t('page_generate.save_failed'), error),
    [t],
  )

  /** `patch` is applied to the latest settings, which may be newer than the ones drawn. */
  const update = useCallback(
    (patch: (current: GenerationSettings) => Partial<GenerationSettings>) => {
      const current = currentSettings(client, voiceId)
      if (!current) return
      const next = { ...current, ...patch(current) }
      const chosen = useGenerateStore.getState().modes[voiceId] ?? defaultMode(current)
      // The choice sticks even when a change empties the source in use.
      useGenerateStore.getState().setMode(voiceId, chosen)
      writeSettings(client, voiceId, next, chosen, onError)
    },
    [client, voiceId, onError],
  )

  const setMode = useCallback(
    (next: SourceMode) => {
      useGenerateStore.getState().setMode(voiceId, next)
      const current = currentSettings(client, voiceId)
      if (current) writeSettings(client, voiceId, current, next, onError)
    },
    [client, voiceId, onError],
  )

  return {
    settings,
    mode,
    ready: query.data !== undefined,
    error: query.error,
    update,
    setMode,
  }
}

export type VoiceSettings = ReturnType<typeof useVoiceSettings>
