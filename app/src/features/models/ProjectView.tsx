import { MoreHorizontal20Regular } from '@fluentui/react-icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { showApiError } from '@/api/messages'
import {
  deleteProject,
  exportProject,
  projectKeys,
  projectQuery,
  renameProject,
} from '@/api/projects'
import { runListQuery } from '@/api/training'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { TextField } from '@/components/ui/text-field'
import { projectAvatar } from '@/features/avatars/avatar'
import { HeaderAvatar } from '@/features/avatars/HeaderAvatar'
import { useAvatarEditor } from '@/features/avatars/useAvatarEditor'
import { pickSaveFile, revealPath } from '@/platform/files'
import type { ModelStep } from '@/routes/router'
import { useProjectTask, useStartPreprocess } from './data'
import { PreprocessStep } from './PreprocessStep'
import { RecordingsStep } from './RecordingsStep'
import { splitDuration } from './state'
import { StepBar } from './StepBar'
import { RunSwitcher, selectedRun, TrainingStep, type RunSelection } from './TrainingStep'

export function ProjectView({
  projectId,
  step,
  busy,
  narrowMenu,
  onStep,
}: {
  projectId: string
  step: ModelStep
  busy: boolean
  narrowMenu?: ReactNode
  onStep: (step: ModelStep) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const navigate = useNavigate()
  const { data: project, error } = useQuery(projectQuery(projectId))
  const { data: runs = [] } = useQuery(runListQuery(projectId))
  const task = useProjectTask(project?.root)
  const [selection, setSelection] = useState<RunSelection>(null)
  const [focus, setFocus] = useState<{ id: string | null } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const preprocess = useStartPreprocess(projectId)
  const avatar = useAvatarEditor({ kind: 'project', id: projectId })

  if (error) {
    return <EmptyState className="flex-1" title={t('page_models.project_missing')} />
  }
  if (!project) return <div className="flex-1" aria-busy />

  const projectBusy = project.busy || !!task
  const included = project.materials.filter((item) => item.included)
  const duration = splitDuration(
    project.materials.reduce((sum, item) => sum + (item.duration ?? 0), 0),
  )
  const done: Record<ModelStep, boolean> = {
    recordings: included.length > 0,
    preprocess: project.initialized,
    training: runs.some((run) => run.status === 'completed'),
  }

  const refresh = () => void client.invalidateQueries({ queryKey: projectKeys.all })

  const rename = async () => {
    const name = renaming?.trim()
    if (!name) return
    try {
      await renameProject(project.id, name)
      setRenaming(null)
      refresh()
    } catch (failure) {
      showApiError(t, t('page_models.rename_failed'), failure)
    }
  }

  const exportPackage = async () => {
    const destination = await pickSaveFile({
      defaultPath: `${project.name}.zip`,
      filters: [{ name: t('page_models.project_package'), extensions: ['zip'] }],
    })
    if (!destination) return
    try {
      await exportProject(project.id, destination)
    } catch (failure) {
      showApiError(t, t('page_models.export_failed'), failure)
    }
  }

  const remove = async (files: boolean) => {
    const ok = await confirm({
      title: files
        ? t('page_models.delete_project_title', { name: project.name })
        : t('page_models.forget_project_title', { name: project.name }),
      description: files
        ? t('page_models.delete_project_description')
        : t('page_models.forget_project_description'),
      confirmLabel: files ? t('page_models.delete_files') : t('page_models.forget_confirm'),
      danger: files,
    })
    if (!ok) return
    try {
      await deleteProject(project.id, files)
      await client.invalidateQueries({ queryKey: projectKeys.all })
      void navigate({ to: '/models', search: {} })
    } catch (failure) {
      showApiError(t, t('page_models.delete_failed'), failure)
    }
  }

  const summary =
    step === 'recordings'
      ? t('page_models.summary_recordings', { count: project.materials.length, ...duration })
      : step === 'preprocess'
        ? t('page_models.summary_preprocess', {
            count: included.length,
            total: project.materials.length,
          })
        : null

  return (
    <>
      {/* One row: long names elide, and the step bar drops its labels before anything wraps. */}
      <header className="flex min-h-10 shrink-0 items-center gap-x-3.5 max-[1320px]:gap-x-3">
        {narrowMenu}
        {/* The name gives way long before the run pills beside the step bar do. */}
        <div className="flex min-w-26 shrink-[100] items-center gap-1 max-xl:max-w-56">
          <HeaderAvatar source={projectAvatar(project)} onChange={() => void avatar.change()} />
          <h2
            className="m-0 ml-2 min-w-0 truncate font-display text-[23px] font-extrabold"
            title={project.name}
          >
            {project.name}
          </h2>
          <Menu
            trigger={
              <button
                type="button"
                aria-label={t('page_models.project_actions')}
                className="flex size-[30px] shrink-0 items-center justify-center rounded-control-sm border-0 bg-transparent p-0 text-muted hover:bg-fill hover:text-fg"
              >
                <MoreHorizontal20Regular aria-hidden />
              </button>
            }
          >
            <MenuItem onClick={() => setRenaming(project.name)}>{t('page_models.rename')}</MenuItem>
            <MenuItem onClick={() => void avatar.change()}>
              {t('page_models.avatar_change')}
            </MenuItem>
            {project.avatar && (
              <MenuItem onClick={() => void avatar.reset()}>
                {t('page_models.avatar_reset')}
              </MenuItem>
            )}
            <MenuItem onClick={() => void revealPath(project.root)}>
              {t('page_models.open_folder')}
            </MenuItem>
            <MenuItem onClick={() => void exportPackage()}>
              {t('page_models.export_project')}
            </MenuItem>
            {step === 'preprocess' && project.initialized && (
              <MenuItem disabled={projectBusy || busy} onClick={() => void preprocess()}>
                {t('page_models.preprocess_again')}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem disabled={projectBusy} onClick={() => void remove(false)}>
              {t('page_models.forget_project')}
            </MenuItem>
            <MenuItem danger disabled={projectBusy} onClick={() => void remove(true)}>
              {t('page_models.delete_project')}
            </MenuItem>
          </Menu>
        </div>
        <StepBar current={step} done={done} onSelect={onStep} />
        {step === 'training' ? (
          <RunSwitcher
            runs={runs}
            current={selectedRun(runs, selection)}
            creating={selection === 'new' || runs.length === 0}
            onSelect={setSelection}
          />
        ) : (
          summary && (
            <span className="ml-auto text-xs font-semibold whitespace-nowrap text-muted">
              {summary}
            </span>
          )
        )}
      </header>
      {avatar.dialog}

      {step === 'recordings' && (
        <RecordingsStep
          key={project.id}
          project={project}
          busy={projectBusy}
          focus={focus?.id ?? null}
        />
      )}
      {step === 'preprocess' && (
        <PreprocessStep
          key={project.id}
          project={project}
          task={task}
          busy={projectBusy}
          waiting={busy && !projectBusy}
          onOpenRecording={(id) => {
            setFocus({ id })
            onStep('recordings')
          }}
          onTrain={() => onStep('training')}
        />
      )}
      {step === 'training' && (
        <TrainingStep
          project={project}
          runs={runs}
          selection={selection}
          onSelect={setSelection}
          task={task}
          busy={busy}
          onPreprocess={() => onStep('preprocess')}
        />
      )}

      <Dialog
        open={renaming !== null}
        onOpenChange={(open) => !open && setRenaming(null)}
        title={t('page_models.rename')}
        footer={
          <>
            <DialogClose render={<Button size="pill">{t('ui.cancel')}</Button>} />
            <Button
              variant="primary"
              size="pill"
              disabled={!renaming?.trim()}
              onClick={() => void rename()}
            >
              {t('page_models.save')}
            </Button>
          </>
        }
      >
        <TextField
          label={t('page_models.model_name')}
          value={renaming ?? ''}
          maxLength={200}
          onChange={(event) => setRenaming(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && void rename()}
        />
      </Dialog>
    </>
  )
}
