import { CaretDown12Filled, Checkmark16Regular } from '@fluentui/react-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { showApiError } from '@/api/messages'
import {
  createModelGroup,
  deleteModelGroup,
  moveToModelGroup,
  renameModelGroup,
  useModelGroups,
  modelGroupsKey,
  type ModelGroup,
} from '@/api/modelGroups'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { confirm } from '@/components/ui/confirm'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { LIST_ITEM } from '@/components/ui/popup'
import { useSettingsStore } from '@/stores/settings'
import { NameDialog } from './NameDialog'

const NAME_LIMIT = 40

/** Whether a part of a model list is open. The choice is kept, the same on every page. */
export function useGroupOpen(id: string): [open: boolean, toggle: () => void] {
  const closed = useSettingsStore((state) => state.closedGroups)
  const setClosed = useSettingsStore((state) => state.setClosedGroups)
  const open = !closed.includes(id)
  return [open, () => setClosed(open ? [...closed, id] : closed.filter((value) => value !== id))]
}

/** The heading of a part of a model list. With `onToggle` it opens and closes the part. */
export function GroupHeading({
  label,
  note,
  open = true,
  onToggle,
  actions,
  className,
}: {
  label: string
  note?: ReactNode
  open?: boolean
  onToggle?: () => void
  actions?: ReactNode
  className?: string
}) {
  const text = (
    <>
      <span className="min-w-0 truncate" title={label}>
        {label}
      </span>
      {note !== undefined && <span className="shrink-0 font-semibold">{note}</span>}
    </>
  )
  return (
    <div
      className={cn(
        'flex shrink-0 items-center gap-1.5 px-2.5 text-xs font-bold text-muted',
        className,
      )}
    >
      {onToggle ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left text-xs font-bold text-muted hover:text-fg"
        >
          <CaretDown12Filled
            aria-hidden
            className={cn('shrink-0 transition-transform duration-200', !open && '-rotate-90')}
          />
          {text}
        </button>
      ) : (
        text
      )}
      {actions}
    </div>
  )
}

/** Making, renaming and deleting categories; `dialog` is to be rendered. */
export function useGroupEditor() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [editing, setEditing] = useState<{ id: string | null; name: string } | null>(null)
  const refresh = () => client.invalidateQueries({ queryKey: modelGroupsKey })

  const save = async (name: string) => {
    try {
      if (editing?.id) await renameModelGroup(editing.id, name)
      else await createModelGroup(name)
      await refresh()
      return true
    } catch (error) {
      showApiError(t, t('page_models.group_save_failed'), error)
      return false
    }
  }

  const remove = async (group: ModelGroup) => {
    const agreed = await confirm({
      title: t('page_models.group_delete_title', { name: group.name }),
      description: t('page_models.group_delete_description'),
      confirmLabel: t('page_models.group_delete'),
    })
    if (!agreed) return
    try {
      client.setQueryData(modelGroupsKey, await deleteModelGroup(group.id))
    } catch (error) {
      showApiError(t, t('page_models.group_save_failed'), error)
    }
  }

  return {
    create: () => setEditing({ id: null, name: '' }),
    rename: (group: ModelGroup) => setEditing(group),
    remove,
    dialog: editing && (
      <NameDialog
        title={t(editing.id ? 'page_models.group_rename' : 'page_models.group_new')}
        label={t('page_models.group_name')}
        initial={editing.name}
        maxLength={NAME_LIMIT}
        onSave={save}
        onClose={() => setEditing(null)}
      />
    ),
  }
}

/** Chooses the category of a project or an imported model, by its id. */
export function MoveToGroupDialog({
  id,
  name,
  onClose,
}: {
  id: string
  name: string
  onClose: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { groups, members } = useModelGroups()
  const [naming, setNaming] = useState(false)
  const current = members[id] ?? null

  const move = async (group: string | null) => {
    try {
      client.setQueryData(modelGroupsKey, await moveToModelGroup([id], group))
      onClose()
      return true
    } catch (error) {
      showApiError(t, t('page_models.group_save_failed'), error)
      return false
    }
  }

  const createAndMove = async (value: string) => {
    try {
      const group = await createModelGroup(value)
      return await move(group.id)
    } catch (error) {
      showApiError(t, t('page_models.group_save_failed'), error)
      return false
    }
  }

  if (naming || groups.length === 0) {
    return (
      <NameDialog
        title={t('page_models.group_new')}
        label={t('page_models.group_name')}
        initial=""
        maxLength={NAME_LIMIT}
        onSave={createAndMove}
        onClose={groups.length === 0 ? onClose : () => setNaming(false)}
      />
    )
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('page_models.group_move_title', { name })}
      footer={
        <>
          <Button size="pill" className="mr-auto" onClick={() => setNaming(true)}>
            {t('page_models.group_new')}
          </Button>
          <DialogClose render={<Button size="pill">{t('ui.cancel')}</Button>} />
        </>
      }
    >
      <div className="flex max-h-[45vh] flex-col gap-0.5 overflow-y-auto">
        {[{ id: null, name: t('page_models.group_none') }, ...groups].map((group) => (
          <button
            key={group.id ?? ''}
            type="button"
            aria-pressed={group.id === current}
            onClick={() => void move(group.id)}
            className={cn(
              LIST_ITEM,
              'w-full shrink-0 cursor-pointer border-0 text-left text-fg hover:bg-accent-soft',
              group.id === current ? 'bg-accent-soft' : 'bg-transparent',
            )}
          >
            <span className="min-w-0 flex-1 truncate" title={group.name}>
              {group.name}
            </span>
            {group.id === current && (
              <Checkmark16Regular aria-hidden className="shrink-0 text-accent-text" />
            )}
          </button>
        ))}
      </div>
    </Dialog>
  )
}
