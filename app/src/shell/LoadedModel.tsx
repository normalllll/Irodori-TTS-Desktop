import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { computeKey, unloadModel, useCompute } from '@/api/compute'
import { showApiError } from '@/api/messages'
import { Button } from '@/components/ui/button'
import { laneOf, useTaskStore } from '@/stores/tasks'

/** That a speech model is loaded, with the button that unloads it. Nothing without one. */
export function LoadedModel() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const loaded = useCompute()?.model_loaded
  const computing = useTaskStore((state) =>
    Object.values(state.tasks).some((task) => laneOf(task.kind) === 'compute'),
  )
  const [unloading, setUnloading] = useState(false)
  if (!loaded) return null

  const unload = async () => {
    setUnloading(true)
    try {
      client.setQueryData(computeKey, await unloadModel())
    } catch (error) {
      showApiError(t, t('app_shell.unload_failed'), error)
      void client.invalidateQueries({ queryKey: computeKey })
    } finally {
      setUnloading(false)
    }
  }

  return (
    <div className="flex items-center justify-between gap-3 text-[12.5px]">
      <span className="min-w-0 text-fg-3">{t('app_shell.model_loaded')}</span>
      <Button size="sm" disabled={unloading || computing} onClick={() => void unload()}>
        {t(unloading ? 'app_shell.unloading_model' : 'app_shell.unload_model')}
      </Button>
    </div>
  )
}
