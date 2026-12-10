import { Stop16Filled } from '@fluentui/react-icons'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { showError } from '@/components/ui/toasts'
import { useTaskStore, type RunningTask } from '@/stores/tasks'
import { taskKindKey } from './taskKind'

function TaskRow({ task }: { task: RunningTask }) {
  const { t } = useTranslation()
  const name = t(taskKindKey(task.kind))
  const percent = task.total > 0 ? Math.min(100, Math.floor((task.step / task.total) * 100)) : null

  const stop = async () => {
    useTaskStore.getState().setStatus(task.id, 'stopping')
    try {
      await api.cancelTask(task.id)
    } catch (error) {
      useTaskStore.getState().setStatus(task.id, task.status)
      showError(t('app_shell.toast_stop_failed'), error instanceof Error ? error.message : '')
    }
  }

  return (
    <div className="flex h-11 min-w-0 items-center gap-3 pr-2 pl-4">
      <span className="max-w-48 shrink-0 truncate text-[13px] font-bold" title={name}>
        {name}
      </span>
      {(task.status === 'saving' || task.status === 'stopping') && (
        <span className="shrink-0 text-xs whitespace-nowrap text-muted">
          {t(task.status === 'saving' ? 'app_shell.task_saving' : 'app_shell.task_stopping')}
        </span>
      )}
      <Progress value={percent} label={name} className="flex-1" />
      {percent !== null && (
        <span className="shrink-0 text-xs whitespace-nowrap text-muted">
          {task.step} / {task.total} · {percent}%
        </span>
      )}
      <Button
        aria-label={t('app_shell.task_stop_name', { task: name })}
        disabled={task.status === 'stopping'}
        onClick={() => void stop()}
      >
        <Stop16Filled aria-hidden />
        {t('app_shell.task_stop')}
      </Button>
    </div>
  )
}

export function TaskBar() {
  const { t } = useTranslation()
  const tasks = useTaskStore((state) => state.tasks)
  const running = Object.values(tasks)
  if (running.length === 0) return null

  return (
    <section
      aria-label={t('app_shell.task_bar_label')}
      className="shrink-0 rounded-card bg-surface shadow-panel"
    >
      {running.map((task) => (
        <TaskRow key={task.id} task={task} />
      ))}
    </section>
  )
}
