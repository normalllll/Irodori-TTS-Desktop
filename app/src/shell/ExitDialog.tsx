import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage } from '@/api/messages'
import { busyState, stopCurrentTask } from '@/api/settings'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { isTauri, writeErrorLog } from '@/platform/tauri'
import { createExitFlow, useExitStore } from './exit'

const closeWindow = async () => {
  if (isTauri()) await getCurrentWindow().destroy()
}

/** Asks before closing the window while a task runs. */
export function ExitDialog() {
  const { t } = useTranslation()
  const state = useExitStore()
  const [flow] = useState(() =>
    createExitFlow({ busy: busyState, stop: stopCurrentTask, close: closeWindow }),
  )

  useEffect(() => {
    if (!isTauri()) return
    const listening = getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault()
      void flow.request()
    })
    listening.catch((error: unknown) => writeErrorLog(`Close handling failed: ${String(error)}`))
    return () => {
      void listening.then((unlisten) => unlisten())
    }
  }, [flow])

  const savesOnStop = state.phase !== 'idle' && state.savesOnStop
  const stopping = state.phase === 'stopping'

  return (
    <Dialog
      open={state.phase !== 'idle'}
      onOpenChange={(open) => !open && flow.cancel()}
      title={t('app_shell.exit_title')}
      description={t(savesOnStop ? 'app_shell.exit_training' : 'app_shell.exit_task')}
      footer={
        <>
          <Button onClick={flow.cancel}>{t('ui.cancel')}</Button>
          <Button variant="destructive" onClick={() => void flow.quit()}>
            {t('app_shell.exit_now')}
          </Button>
          <Button variant="primary" disabled={stopping} onClick={() => void flow.stopAndQuit()}>
            {t(savesOnStop ? 'app_shell.exit_save_and_quit' : 'app_shell.exit_stop_and_quit')}
          </Button>
        </>
      }
    >
      {stopping && (
        <p role="status" className="m-0 text-[13px] font-bold text-accent-text">
          {t(savesOnStop ? 'app_shell.exit_saving' : 'app_shell.exit_stopping')}
        </p>
      )}
      {state.phase === 'asking' && state.error !== undefined && (
        <p role="alert" className="m-0 text-[13px] break-words text-danger-text">
          {t('app_shell.toast_stop_failed')}: {apiErrorMessage(t, state.error)}
        </p>
      )}
    </Dialog>
  )
}
