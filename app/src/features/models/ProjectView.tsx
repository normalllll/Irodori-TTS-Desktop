import { MoreHorizontal20Regular } from '@fluentui/react-icons'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage } from '@/api/messages'
import { projectQuery } from '@/api/projects'
import { runListQuery } from '@/api/training'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Menu, MenuItem } from '@/components/ui/menu'
import { projectAvatar } from '@/features/avatars/avatar'
import { HeaderAvatar } from '@/features/avatars/HeaderAvatar'
import type { ModelStep } from '@/routes/router'
import { useProjectTask, useStartPreprocess } from './data'
import { useModelActions } from './useModelActions'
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
  const { data: project, error, refetch } = useQuery(projectQuery(projectId))
  const { data: runs = [], isPending: runsPending } = useQuery(runListQuery(projectId))
  const task = useProjectTask(project?.root)
  const [selection, setSelection] = useState<RunSelection>(null)
  const [focus, setFocus] = useState<{ id: string | null } | null>(null)
  const preprocess = useStartPreprocess(projectId)
  const actions = useModelActions()

  if (error) {
    return (
      <>
        {narrowMenu && <div>{narrowMenu}</div>}
        <EmptyState
          align="start"
          title={apiErrorMessage(t, error)}
          action={
            <Button size="pill" onClick={() => void refetch()}>
              {t('page_start.retry')}
            </Button>
          }
        />
      </>
    )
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
        {/* The name gives way before the run pills beside the step bar do, but below 1280px it is
            already short, so there it keeps its width and the step labels go instead. */}
        <div className="flex min-w-26 shrink-[9999] items-center gap-1 max-xl:max-w-56 max-xl:shrink-0">
          <HeaderAvatar
            source={projectAvatar(project)}
            onChange={() => void actions.changeAvatar({ kind: 'project', id: projectId })}
          />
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
            {actions.projectItems(project, {
              busy: projectBusy,
              extra: step === 'preprocess' && project.initialized && (
                <MenuItem disabled={projectBusy || busy} onClick={() => void preprocess()}>
                  {t('page_models.preprocess_again')}
                </MenuItem>
              ),
            })}
          </Menu>
        </div>
        <StepBar current={step} done={done} onSelect={onStep} />
        {step === 'training'
          ? // Without a run the page is the form for the first one.
            runs.length > 0 && (
              <RunSwitcher
                runs={runs}
                current={selectedRun(runs, selection)}
                creating={selection === 'new'}
                onSelect={setSelection}
              />
            )
          : summary && (
              <span className="ml-auto text-xs font-semibold whitespace-nowrap text-muted">
                {summary}
              </span>
            )}
      </header>
      {actions.dialog}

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
      {/* Without a run the form for one opens, and it asks the card for its recommendation. */}
      {step === 'training' && !runsPending && (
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
    </>
  )
}
