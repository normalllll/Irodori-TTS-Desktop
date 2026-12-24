import {
  ArrowClockwise16Regular,
  DocumentText16Regular,
  FolderZip16Regular,
} from '@fluentui/react-icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage, showApiError } from '@/api/messages'
import {
  exportDiagnostics,
  retryTask,
  settingsKeys,
  taskLog,
  useRecentTasks,
  type TaskView,
} from '@/api/settings'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { pickSaveFile, revealPath } from '@/platform/files'
import { taskKindKey } from '@/shell/taskKind'
import { laneOf, useTaskStore } from '@/stores/tasks'
import { lastFailedTask } from './logic'
import { Card, PathText, Row } from './parts'

const STATUSES = [
  'preparing',
  'running',
  'stop_requested',
  'saving',
  'completed',
  'stopped',
  'failed',
  'interrupted',
]

function useTaskLabel() {
  const { t, i18n } = useTranslation()
  return (task: TaskView) => {
    const when = new Date(task.created).toLocaleString(i18n.language, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    const status = STATUSES.includes(task.status)
      ? t(`page_settings.status_${task.status}`)
      : task.status
    return `${t(taskKindKey(task.kind))} · ${when} · ${status}`
  }
}

function LogDialog({ task, onClose }: { task: TaskView | null; onClose: () => void }) {
  const { t } = useTranslation()
  const label = useTaskLabel()
  const log = useQuery({
    queryKey: [...settingsKeys.tasks, task?.id, 'log'],
    queryFn: ({ signal }) => taskLog(task!.id, signal),
    enabled: task !== null,
  })
  return (
    <Dialog
      open={task !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t('page_settings.task_log')}
      description={task ? label(task) : undefined}
      className="w-[min(52rem,calc(100vw-2rem))]"
      footer={
        <>
          <Button
            disabled={!log.data}
            onClick={() => void navigator.clipboard.writeText(log.data ?? '')}
          >
            {t('page_settings.copy')}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t('page_settings.close')}
          </Button>
        </>
      }
    >
      <pre className="scrollbar-clear-corner m-0 max-h-[50vh] overflow-auto rounded-card bg-fill p-3 font-mono text-xs break-all whitespace-pre-wrap select-text">
        {log.error
          ? apiErrorMessage(t, log.error)
          : log.isPending
            ? t('page_settings.loading')
            : log.data || t('page_settings.log_empty')}
      </pre>
    </Dialog>
  )
}

export function DiagnosticsCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const label = useTaskLabel()
  const tasks = useRecentTasks().data ?? []
  const running = useTaskStore((state) => state.tasks)
  const [selected, setSelected] = useState<string | null>(null)
  const [shown, setShown] = useState<TaskView | null>(null)
  const [includeLogs, setIncludeLogs] = useState(false)
  const [exported, setExported] = useState<string | null>(null)
  const current = tasks.find((task) => task.id === selected) ?? tasks[0]
  const failed = lastFailedTask(tasks)
  // A retry waits only for its own lane: a download does not hold up compute work.
  const busy =
    !!failed && Object.values(running).some((task) => laneOf(task.kind) === laneOf(failed.kind))

  const exportBundle = async () => {
    const destination = await pickSaveFile({
      defaultPath: t('page_settings.export_name'),
      filters: [{ name: 'zip', extensions: ['zip'] }],
    })
    if (!destination) return
    try {
      setExported((await exportDiagnostics(destination, includeLogs)).path)
    } catch (error) {
      showApiError(t, t('page_settings.export_failed'), error)
    }
  }

  const retry = async () => {
    if (!failed) return
    try {
      await retryTask(failed.id)
      await queryClient.invalidateQueries({ queryKey: settingsKeys.tasks })
    } catch (error) {
      showApiError(t, t('page_settings.action_failed'), error)
    }
  }

  return (
    <Card title={t('page_settings.diagnostics')}>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-[13px] font-bold">{t('page_settings.task_log')}</span>
        {current ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Select
              aria-label={t('page_settings.task')}
              className="min-w-72 flex-1"
              value={current.id}
              onValueChange={setSelected}
              options={tasks.map((task) => ({ value: task.id, label: label(task) }))}
            />
            <Button size="pill" onClick={() => setShown(current)}>
              <DocumentText16Regular aria-hidden />
              {t('page_settings.view_log')}
            </Button>
          </div>
        ) : (
          <span className="text-xs text-muted">{t('page_settings.no_tasks')}</span>
        )}
      </div>
      <Row
        label={t('page_settings.export')}
        hint={
          <>
            {t('page_settings.export_hint')}
            {exported && <PathText>{t('page_settings.exported', { path: exported })}</PathText>}
          </>
        }
      >
        {exported && (
          <Button onClick={() => void revealPath(exported)}>{t('page_settings.show_file')}</Button>
        )}
        <Button onClick={() => void exportBundle()}>
          <FolderZip16Regular aria-hidden />
          {t('page_settings.export_action')}
        </Button>
      </Row>
      <Row label={t('page_settings.include_logs')} hint={t('page_settings.include_logs_hint')}>
        <Switch
          aria-label={t('page_settings.include_logs')}
          checked={includeLogs}
          onCheckedChange={setIncludeLogs}
        />
      </Row>
      <Row
        label={t('page_settings.retry')}
        hint={failed ? label(failed) : t('page_settings.no_failed')}
      >
        <Button disabled={!failed || busy} onClick={() => void retry()}>
          <ArrowClockwise16Regular aria-hidden />
          {t('page_settings.retry_action')}
        </Button>
      </Row>
      <LogDialog task={shown} onClose={() => setShown(null)} />
    </Card>
  )
}
