import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import { batchBody, generationApi, type GenerationSettings } from '@/api/generation'
import { apiErrorMessage, isMessage, showApiError, translateMessage } from '@/api/messages'
import { useTaskFollow } from '@/api/taskEvents'
import type { HistoryRecord, ParsedItem } from '@/api/generation'
import { flushSaves, KEYS } from './queries'
import { useGenerateStore } from './store'

/** Each item of a batch counts as this many steps of its task. */
const ITEM_STEPS = 100

export type BatchOutcome = 'done' | 'stopped' | 'failed'

/** The batch run of the page, followed whether or not its dialog is open. */
export function useBatch(history: readonly HistoryRecord[]) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { taskId, before, items } = useGenerateStore((state) => state.batch)
  const follow = useTaskFollow(taskId)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)

  const final = follow.final
  useEffect(() => {
    if (final) void client.invalidateQueries({ queryKey: KEYS.history })
  }, [final, client])

  const start = async (loraModelId: string, settings: GenerationSettings, next: ParsedItem[]) => {
    setStartError(null)
    setStarting(true)
    try {
      flushSaves()
      const existing = await generationApi.history()
      const { task_id } = await generationApi.startBatch(batchBody(loraModelId, settings, next))
      useGenerateStore.getState().setBatch({
        taskId: task_id,
        before: existing.map((record) => record.id),
        items: next,
      })
    } catch (failure) {
      setStartError(apiErrorMessage(t, failure))
    } finally {
      setStarting(false)
    }
  }

  const stop = async () => {
    if (!taskId) return
    try {
      await api.cancelTask(taskId)
    } catch (failure) {
      showApiError(t, t('app_shell.toast_stop_failed'), failure)
    }
  }

  let outcome: BatchOutcome | null = null
  if (final?.event === 'error') outcome = 'failed'
  else if (follow.status === 'stopped' && final) outcome = 'stopped'
  else if (final) outcome = 'done'

  const message = final?.event === 'error' ? final.message : null
  const count = items.length

  return {
    running: starting || (taskId !== null && final === null),
    started: taskId !== null,
    stopping: follow.status === 'stop_requested',
    count,
    /** The item being made, from 1. */
    current: Math.min(count, Math.floor((follow.step ?? 0) / ITEM_STEPS) + 1),
    percent: follow.total ? Math.min(100, ((follow.step ?? 0) / follow.total) * 100) : null,
    outcome,
    error: startError ?? (isMessage(message) ? translateMessage(t, message) : null),
    /** The generations this run has made so far. */
    results: taskId ? history.filter((record) => record.batch && !before.includes(record.id)) : [],
    start,
    stop,
  }
}

export type Batch = ReturnType<typeof useBatch>
