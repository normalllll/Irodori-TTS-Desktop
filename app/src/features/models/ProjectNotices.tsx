import { useQueryClient } from '@tanstack/react-query'
import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/api/client'
import { isMessage, showApiError, translateMessage, type Message } from '@/api/messages'
import { loraModelKeys } from '@/api/loraModels'
import {
  ignoreUnlisted,
  openProjectFolder,
  projectKeys,
  relocateProject,
  removeUnavailable,
  type UnavailableProject,
  type UnlistedProject,
} from '@/api/projects'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Popover } from '@/components/ui/popover'
import { pickFolder } from '@/platform/files'

/** Runs a change to the list of projects and reads the list again. */
function useListChange() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [working, setWorking] = useState(false)
  const run = async (failed: string, action: () => Promise<unknown>) => {
    setWorking(true)
    try {
      await action()
      return true
    } catch (error) {
      showApiError(t, failed, error)
      return false
    } finally {
      setWorking(false)
      void client.invalidateQueries({ queryKey: projectKeys.all })
      void client.invalidateQueries({ queryKey: loraModelKeys.all })
    }
  }
  return { working, run }
}

/** What to ask when the project in the chosen folder has another name than the one looked for
 * and nothing else tells them apart. */
function unconfirmedProject(error: unknown): Message | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const body = error.body as { unconfirmed?: unknown; error?: unknown } | null | undefined
  return body?.unconfirmed && isMessage(body.error) ? body.error : null
}

export const unavailableText = (project: UnavailableProject) =>
  project.reason === 'missing' ? 'page_models.folder_missing' : 'page_models.project_unreadable'

/** What can be done about a listed project that cannot be opened. */
export function UnavailablePopover({
  project,
  trigger,
}: {
  project: UnavailableProject
  trigger: ReactElement
}) {
  const { t } = useTranslation()
  const { working, run } = useListChange()
  const locate = async () => {
    const folder = await pickFolder()
    if (!folder) return
    await run(t('page_models.relocate_failed'), async () => {
      try {
        await relocateProject(project.location, folder)
      } catch (failure) {
        const question = unconfirmedProject(failure)
        if (!question) throw failure
        const agreed = await confirm({
          title: t('page_models.relocate_other_title'),
          description: `${translateMessage(t, question)}\n${t('page_models.relocate_other_description')}`,
          confirmLabel: t('page_models.relocate_other_confirm'),
        })
        if (agreed) await relocateProject(project.location, folder, true)
      }
    })
  }
  const missing = project.reason === 'missing'
  const error = project.error && isMessage(project.error) ? project.error : null
  return (
    <Popover aria-label={project.name} className="flex w-80 flex-col gap-2.5" trigger={trigger}>
      <span className="text-[13.5px] font-bold break-words">{project.name}</span>
      <p className="m-0 text-xs leading-relaxed text-muted">
        {t(missing ? 'page_models.folder_missing_hint' : 'page_models.project_unreadable_hint')}
      </p>
      <span className="rounded-[10px] bg-fill px-2.5 py-2 text-xs break-all select-text">
        {project.root}
      </span>
      {error && (
        <span className="text-xs font-bold break-words text-danger-text select-text">
          {translateMessage(t, error)}
        </span>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button variant="primary" size="pill" disabled={working} onClick={() => void locate()}>
          {t('page_models.relocate')}
        </Button>
        <Button
          size="pill"
          disabled={working}
          onClick={() =>
            void run(t('page_models.delete_failed'), () => removeUnavailable(project.location))
          }
        >
          {t('page_models.forget_project')}
        </Button>
      </div>
    </Popover>
  )
}

/** Projects in the project folder that are not on the list, to add back or leave out. */
export function UnlistedProjects({ projects }: { projects: readonly UnlistedProject[] }) {
  const { t } = useTranslation()
  const { working, run } = useListChange()
  if (!projects.length) return null
  const add = (items: readonly UnlistedProject[]) =>
    run(t('page_models.add_back_failed'), async () => {
      for (const item of items) await openProjectFolder(item.root)
    })
  return (
    <Popover
      aria-label={t('page_models.unlisted_title')}
      className="flex w-80 flex-col gap-2.5"
      trigger={
        <button
          type="button"
          className="mx-1 shrink-0 rounded-[12px] border-0 bg-fill px-2.5 py-2 text-left text-xs leading-relaxed font-semibold text-balance text-muted hover:text-fg"
        >
          {t('page_models.unlisted_notice', { count: projects.length })}
        </button>
      }
    >
      <p className="m-0 text-xs leading-relaxed text-muted">{t('page_models.unlisted_hint')}</p>
      <ul className="m-0 flex max-h-60 list-none flex-col gap-1 overflow-y-auto p-0">
        {projects.map((project) => (
          <li
            key={project.id}
            className="flex items-center gap-2 rounded-[10px] bg-fill px-2.5 py-1.5"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[13px] font-bold" title={project.name}>
                {project.name}
              </span>
              <span className="truncate text-xs text-muted" title={project.root}>
                {project.root}
              </span>
            </span>
            <Button
              size="sm"
              className="bg-field!"
              disabled={working}
              aria-label={t('page_models.add_back_named', { name: project.name })}
              onClick={() => void add([project])}
            >
              {t('page_models.add_back')}
            </Button>
          </li>
        ))}
      </ul>
      <Button
        size="pill"
        className="self-start"
        disabled={working}
        onClick={() =>
          void run(t('page_models.save_failed'), () =>
            ignoreUnlisted(projects.map((project) => project.id)),
          )
        }
      >
        {t('page_models.unlisted_ignore')}
      </Button>
    </Popover>
  )
}
