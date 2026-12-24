import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState, type ReactElement, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AvatarOwner } from '@/api/avatars'
import {
  deleteLoraModel,
  exportLoraModel,
  loraModelKeys,
  renameLoraModel,
  type LoraModel,
} from '@/api/loraModels'
import { showApiError } from '@/api/messages'
import {
  deleteProject,
  exportProject,
  projectKeys,
  renameProject,
  type ProjectSummary,
} from '@/api/projects'
import { confirm } from '@/components/ui/confirm'
import { ContextMenu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { useAvatarEditor } from '@/features/avatars/useAvatarEditor'
import { pickSaveFile, revealPath } from '@/platform/files'
import { useProjectTask } from './data'
import { MoveToGroupDialog } from './groups'
import { NameDialog } from './NameDialog'

type ProjectTarget = Pick<ProjectSummary, 'id' | 'name' | 'root' | 'avatar'>

/**
 * What can be done with a project or an imported LoRA model as a whole, for the menu on its page
 * and the one on its row in the list. `dialog` is to be rendered beside them. `onStart` is called
 * before an action, for a list that gives way to it.
 */
export function useModelActions(onStart?: () => void) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const router = useRouter()
  const avatar = useAvatarEditor()
  const [asking, setAsking] = useState<{
    for: 'name' | 'group'
    owner: AvatarOwner
    name: string
  } | null>(null)

  const refresh = (kind: AvatarOwner['kind']) =>
    client.invalidateQueries({ queryKey: kind === 'project' ? projectKeys.all : loraModelKeys.all })

  const rename = async (owner: AvatarOwner, name: string) => {
    try {
      if (owner.kind === 'project') await renameProject(owner.id, name)
      else await renameLoraModel(owner.id, name)
      await refresh(owner.kind)
      return true
    } catch (error) {
      showApiError(t, t('page_models.rename_failed'), error)
      return false
    }
  }

  const exportPackage = async (
    defaultPath: string,
    kind: string,
    write: (destination: string) => Promise<unknown>,
  ) => {
    const destination = await pickSaveFile({
      defaultPath,
      filters: [{ name: kind, extensions: ['zip'] }],
    })
    if (!destination) return
    try {
      await write(destination)
    } catch (error) {
      showApiError(t, t('page_models.export_failed'), error)
    }
  }

  /** Deletes after `question`, and leaves the page of what is gone. */
  const remove = async (
    question: Parameters<typeof confirm>[0],
    owner: AvatarOwner,
    erase: () => Promise<unknown>,
  ) => {
    if (!(await confirm(question))) return
    try {
      await erase()
      await refresh(owner.kind)
      const key = `${owner.kind === 'project' ? 'project' : 'lora'}:${owner.id}`
      const { pathname, search } = router.state.location
      if (pathname === '/models' && search.model === key) {
        void router.navigate({ to: '/models', search: {} })
      }
    } catch (error) {
      showApiError(t, t('page_models.delete_failed'), error)
    }
  }

  const removeProject = (project: ProjectTarget, files: boolean) =>
    remove(
      {
        title: files
          ? t('page_models.delete_project_title', { name: project.name })
          : t('page_models.forget_project_title', { name: project.name }),
        description: files
          ? t('page_models.delete_project_description')
          : t('page_models.forget_project_description'),
        confirmLabel: files ? t('page_models.delete_files') : t('page_models.forget_confirm'),
        danger: files,
      },
      { kind: 'project', id: project.id },
      () => deleteProject(project.id, files),
    )

  const removeLoraModel = (loraModel: LoraModel) =>
    remove(
      {
        title: t('page_models.delete_model_title', { name: loraModel.name }),
        description: t('page_models.delete_model_description'),
        confirmLabel: t('page_models.delete_files'),
        danger: true,
      },
      { kind: 'lora_model', id: loraModel.id },
      () => deleteLoraModel(loraModel.id),
    )

  const exportLora = (loraModel: LoraModel) =>
    exportPackage(`${loraModel.name}-LoRA.zip`, t('page_models.model_package'), (destination) =>
      exportLoraModel(loraModel.id, destination),
    )

  const generateWith = (loraModel: LoraModel) =>
    void router.navigate({ to: '/generate', search: { loraModel: loraModel.id } })

  const item = (
    label: string,
    action: () => unknown,
    props: { danger?: boolean; disabled?: boolean } = {},
  ) => (
    <MenuItem
      {...props}
      onClick={() => {
        onStart?.()
        void action()
      }}
    >
      {label}
    </MenuItem>
  )

  /** Its name, category and picture. */
  const sharedItems = (owner: AvatarOwner, name: string, hasAvatar: boolean) => (
    <>
      {item(t('page_models.rename'), () => setAsking({ for: 'name', owner, name }))}
      {item(t('page_models.group_move'), () => setAsking({ for: 'group', owner, name }))}
      {item(t('page_models.avatar_change'), () => avatar.change(owner))}
      {hasAvatar && item(t('page_models.avatar_reset'), () => avatar.reset(owner))}
    </>
  )

  /** `busy` is whether a task of the project runs; `extra` comes after the harmless actions. */
  const projectItems = (
    project: ProjectTarget,
    { busy, extra }: { busy: boolean; extra?: ReactNode },
  ) => (
    <>
      {sharedItems({ kind: 'project', id: project.id }, project.name, !!project.avatar)}
      {item(t('page_models.open_folder'), () => revealPath(project.root))}
      {item(t('page_models.export_project'), () =>
        exportPackage(`${project.name}.zip`, t('page_models.project_package'), (destination) =>
          exportProject(project.id, destination),
        ),
      )}
      {extra}
      <MenuSeparator />
      {item(t('page_models.forget_project'), () => removeProject(project, false), {
        disabled: busy,
      })}
      {item(t('page_models.delete_project'), () => removeProject(project, true), {
        disabled: busy,
        danger: true,
      })}
    </>
  )

  const loraModelItems = (loraModel: LoraModel) =>
    sharedItems({ kind: 'lora_model', id: loraModel.id }, loraModel.name, !!loraModel.avatar)

  /** For its row, where the buttons of its page are not at hand. */
  const loraModelRowItems = (loraModel: LoraModel) => (
    <>
      {item(t('page_models.use_for_generation'), () => generateWith(loraModel), {
        disabled: !loraModel.base_id,
      })}
      {loraModelItems(loraModel)}
      {item(t('page_models.export_pack'), () => exportLora(loraModel))}
      <MenuSeparator />
      {item(t('page_models.delete_files'), () => removeLoraModel(loraModel), { danger: true })}
    </>
  )

  return {
    projectItems,
    loraModelItems,
    loraModelRowItems,
    changeAvatar: avatar.change,
    exportLoraModel: exportLora,
    removeLoraModel,
    generateWith,
    dialog: (
      <>
        {avatar.dialog}
        {asking?.for === 'name' && (
          <NameDialog
            title={t('page_models.rename')}
            label={t('page_models.model_name')}
            initial={asking.name}
            onSave={(name) => rename(asking.owner, name)}
            onClose={() => setAsking(null)}
          />
        )}
        {asking?.for === 'group' && (
          <MoveToGroupDialog
            id={asking.owner.id}
            name={asking.name}
            onClose={() => setAsking(null)}
          />
        )}
      </>
    ),
  }
}

export type ModelActions = ReturnType<typeof useModelActions>

/** The row of a project in a list, with the project's actions on a right click. */
export function ProjectRow({
  project,
  actions,
  trigger,
}: {
  project: ProjectSummary
  actions: ModelActions
  trigger: ReactElement
}) {
  const task = useProjectTask(project.root)
  return (
    <ContextMenu trigger={trigger}>
      {actions.projectItems(project, { busy: project.busy || !!task })}
    </ContextMenu>
  )
}
