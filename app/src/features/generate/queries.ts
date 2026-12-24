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
  loraModels: ['generation', 'lora_models'] as const,
  history: ['generation', 'history'] as const,
  parameters: (loraModelId: string) => ['generation', 'parameters', loraModelId] as const,
}

/** How long after the last change the settings are written. */
const SAVE_DELAY = 500

export function useLoraModels() {
  return useQuery({
    queryKey: KEYS.loraModels,
    queryFn: ({ signal }) => generationApi.loraModels(signal),
  })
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
  loraModelId: string,
  settings: GenerationSettings,
  onError: (error: unknown) => void,
): void {
  const previous = pending.get(loraModelId)
  if (previous) clearTimeout(previous.timer)
  const write = () => {
    pending.delete(loraModelId)
    generationApi.saveParameters(loraModelId, settings).catch(onError)
  }
  pending.set(loraModelId, { write, timer: setTimeout(write, SAVE_DELAY) })
}

/**
 * A LoRA model's settings: the saved ones, with the source that is not in use kept beside them. The
 * backend is only given the one in use, as it takes no request with both.
 */
export function parametersQuery(loraModelId: string) {
  return {
    queryKey: KEYS.parameters(loraModelId),
    queryFn: async ({ signal }: { signal?: AbortSignal }) => {
      const saved = await generationApi.parameters(loraModelId, signal)
      const { modes, stashes } = useGenerateStore.getState()
      return restoreStash(saved, modes[loraModelId] ?? defaultMode(saved), stashes[loraModelId])
    },
    // The page is the only writer while it is open.
    staleTime: Infinity,
  }
}

/** A LoRA model's settings as last edited, else as loaded. */
export function currentSettings(
  client: QueryClient,
  loraModelId: string,
): GenerationSettings | undefined {
  return (
    useGenerateStore.getState().drafts[loraModelId] ??
    client.getQueryData<GenerationSettings>(KEYS.parameters(loraModelId))
  )
}

/** Changes a LoRA model's settings at once and writes them back after a pause. */
export function writeSettings(
  client: QueryClient,
  loraModelId: string,
  settings: GenerationSettings,
  mode: SourceMode,
  onError: (error: unknown) => void,
): void {
  client.setQueryData(KEYS.parameters(loraModelId), settings)
  useGenerateStore.setState(({ drafts, stashes }) => ({
    drafts: { ...drafts, [loraModelId]: settings },
    stashes: {
      ...stashes,
      [loraModelId]: { voice_caption: settings.voice_caption, references: settings.references },
    },
  }))
  scheduleSave(loraModelId, effectiveSettings(settings, mode), onError)
}

export function useModelSettings(loraModelId: string) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const query = useQuery(parametersQuery(loraModelId))
  const stored = useGenerateStore((state) => state.modes[loraModelId])
  const draft = useGenerateStore((state) => state.drafts[loraModelId])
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
      const current = currentSettings(client, loraModelId)
      if (!current) return
      const next = { ...current, ...patch(current) }
      const chosen = useGenerateStore.getState().modes[loraModelId] ?? defaultMode(current)
      // The choice sticks even when a change empties the source in use.
      useGenerateStore.getState().setMode(loraModelId, chosen)
      writeSettings(client, loraModelId, next, chosen, onError)
    },
    [client, loraModelId, onError],
  )

  const setMode = useCallback(
    (next: SourceMode) => {
      useGenerateStore.getState().setMode(loraModelId, next)
      const current = currentSettings(client, loraModelId)
      if (current) writeSettings(client, loraModelId, current, next, onError)
    },
    [client, loraModelId, onError],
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

export type ModelSettings = ReturnType<typeof useModelSettings>
