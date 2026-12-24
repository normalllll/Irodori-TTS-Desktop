import { useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage } from '@/api/messages'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { useBusy, useModelsRefresh, useProjects, useLoraModels } from '@/features/models/data'
import { ImportedModel } from '@/features/models/ImportedModel'
import { ModelList, ModelMenu, type ModelKey } from '@/features/models/ModelList'
import { NewModelDialog } from '@/features/models/NewModelDialog'
import { ProjectView } from '@/features/models/ProjectView'
import type { ModelsSearch, ModelStep } from './router'

/** Below this page width the model list folds into a menu. */
const NARROW = 1100

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    setWidth(element.clientWidth)
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}

export function ModelsPage() {
  const { t } = useTranslation()
  const search = useSearch({ from: '/models' })
  const navigate = useNavigate({ from: '/models' })
  const root = useRef<HTMLDivElement>(null)
  const narrow = useWidth(root) < NARROW
  const {
    data: projects,
    isPending: projectsPending,
    error: projectsError,
    refetch: refetchProjects,
  } = useProjects()
  const {
    data: loraModels = [],
    isPending: loraModelsPending,
    error: loraModelsError,
    refetch: refetchLoraModels,
  } = useLoraModels()
  const busy = useBusy()
  useModelsRefresh()

  const imported = loraModels.filter((loraModel) => loraModel.source === 'imported')
  const fallback: ModelKey | undefined = projects?.[0]
    ? `project:${projects[0].id}`
    : imported[0]
      ? `lora:${imported[0].id}`
      : undefined
  const exists = (key: string | undefined) =>
    !!key &&
    ((key.startsWith('project:') && projects?.some((project) => `project:${project.id}` === key)) ||
      (key.startsWith('lora:') && loraModels.some((loraModel) => `lora:${loraModel.id}` === key)))
  const error = projectsError ?? loraModelsError
  const loaded = !projectsPending && !loraModelsPending && !error
  const selected = exists(search.model) ? search.model : loaded ? fallback : search.model
  const step: ModelStep = search.step ?? 'recordings'

  // A model that is gone (deleted, or from another data folder) gives way to the first one.
  useEffect(() => {
    if (loaded && selected !== search.model) {
      void navigate({
        search: (prev: ModelsSearch) => ({ ...prev, model: selected }),
        replace: true,
      })
    }
  }, [loaded, selected, search.model, navigate])

  const select = (key: ModelKey) =>
    void navigate({ search: { model: key, step: key.startsWith('project:') ? step : undefined } })
  const setStep = (next: ModelStep) =>
    void navigate({ search: (prev: ModelsSearch) => ({ ...prev, step: next }) })
  const openCreate = () =>
    void navigate({ search: (prev: ModelsSearch) => ({ ...prev, create: true }) })
  const closeCreate = () =>
    void navigate({
      search: (prev: ModelsSearch) => ({ ...prev, create: undefined }),
      replace: true,
    })

  const listProps = {
    projects: projects ?? [],
    loraModels,
    selected,
    onSelect: select,
    // Without any model the page itself holds the button that makes the first one.
    onCreate: loaded && !selected ? undefined : openCreate,
    loading: !loaded,
  }
  const menu = narrow ? <ModelMenu {...listProps} /> : undefined
  const projectId = selected?.startsWith('project:') ? selected.slice('project:'.length) : null
  const loraModel = selected?.startsWith('lora:')
    ? loraModels.find((entry) => `lora:${entry.id}` === selected)
    : undefined

  return (
    <div ref={root} className="flex h-full min-h-[460px] min-w-0 gap-6">
      {!narrow && <ModelList {...listProps} />}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        {projectId ? (
          <ProjectView
            key={projectId}
            projectId={projectId}
            step={step}
            busy={busy}
            narrowMenu={menu}
            onStep={setStep}
          />
        ) : loraModel ? (
          <ImportedModel key={loraModel.id} loraModel={loraModel} narrowMenu={menu} />
        ) : error ? (
          <>
            {menu && <div>{menu}</div>}
            <EmptyState
              align="start"
              title={apiErrorMessage(t, error)}
              action={
                <Button
                  size="pill"
                  onClick={() => void Promise.all([refetchProjects(), refetchLoraModels()])}
                >
                  {t('page_start.retry')}
                </Button>
              }
            />
          </>
        ) : loaded ? (
          <>
            {menu && <div>{menu}</div>}
            <EmptyState
              align="start"
              title={t('page_models.empty_title')}
              description={t('page_models.empty_hint')}
              action={
                <Button variant="primary" size="pill" onClick={openCreate}>
                  {t('page_models.new_model')}
                </Button>
              }
            />
          </>
        ) : null}
      </div>
      <NewModelDialog
        open={!!search.create}
        onClose={closeCreate}
        onCreated={(key) => {
          if (key)
            void navigate({
              search: { model: key, step: key.startsWith('project:') ? 'recordings' : undefined },
            })
          else closeCreate()
        }}
      />
    </div>
  )
}
