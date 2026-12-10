import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import { generationApi, generationBody } from '@/api/generation'
import { apiErrorMessage, isMessage, showApiError, translateMessage } from '@/api/messages'
import { useTaskEvents, useTaskFollow } from '@/api/taskEvents'
import { useTaskStore } from '@/stores/tasks'
import { flushSaves, KEYS } from './queries'
import { useGenerateStore } from './store'

/** The one generation the page can run: starting, following and stopping it. */
export function useGeneration() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const taskId = useGenerateStore((state) => state.taskId)
  const error = useGenerateStore((state) => state.error)
  const follow = useTaskFollow(taskId)
  const [starting, setStarting] = useState(false)
  // What the worker is busy with before the first step, such as loading the model.
  const [stage, setStage] = useState<{ taskId: string; message: string } | null>(null)

  useTaskEvents(
    (event) => {
      if (event.event === 'stage' && isMessage(event.message)) {
        setStage({ taskId: event.task_id, message: translateMessage(t, event.message) })
      }
    },
    [t],
  )

  const final = follow.final
  useEffect(() => {
    if (!final || final.task_id !== useGenerateStore.getState().taskId) return
    const message = final.event === 'error' ? final.message : null
    const record = final.result as { id?: unknown } | null | undefined
    useGenerateStore.setState({
      taskId: null,
      error: isMessage(message) ? translateMessage(t, message) : null,
      // A new result is shown; a stopped or failed run leaves the output as it was.
      ...(typeof record?.id === 'string' && { outputId: record.id }),
    })
    void client.invalidateQueries({ queryKey: KEYS.history })
  }, [final, client, t])

  const start = async (body: ReturnType<typeof generationBody>) => {
    useGenerateStore.setState({ error: null })
    setStarting(true)
    try {
      flushSaves()
      const { task_id } = await generationApi.generate(body)
      useGenerateStore.setState({ taskId: task_id })
    } catch (failure) {
      useGenerateStore.setState({ error: apiErrorMessage(t, failure) })
    } finally {
      setStarting(false)
    }
  }

  const stop = async () => {
    if (!taskId) return
    useTaskStore.getState().setStatus(taskId, 'stopping')
    try {
      await api.cancelTask(taskId)
    } catch (failure) {
      useTaskStore.getState().setStatus(taskId, 'running')
      showApiError(t, t('app_shell.toast_stop_failed'), failure)
    }
  }

  const stopping = follow.status === 'stop_requested'
  return {
    running: starting || taskId !== null,
    stoppable: taskId !== null && !stopping,
    stopping,
    step: follow.step,
    total: follow.total,
    stage: stage && stage.taskId === taskId && !follow.total ? stage.message : null,
    error,
    start,
    stop,
  }
}

export type Generation = ReturnType<typeof useGeneration>
