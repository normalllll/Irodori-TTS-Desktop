import {
  Add16Regular,
  ArrowSort16Regular,
  ChevronDown16Regular,
  Dismiss12Regular,
  MoreHorizontal16Regular,
  Search16Regular,
} from '@fluentui/react-icons'
import { useQuery } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { LoraModel } from '@/api/loraModels'
import type { ProjectSummary, UnavailableProject } from '@/api/projects'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import {
  ContextMenu,
  Menu,
  MenuGroup,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from '@/components/ui/menu'
import { Popover } from '@/components/ui/popover'
import { LIST_ITEM } from '@/components/ui/popup'
import { projectAvatar, loraModelAvatar, type AvatarSource } from '@/features/avatars/avatar'
import { ModelAvatar } from '@/features/avatars/ModelAvatar'
import { projectNoticesQuery, taskListQuery } from '@/api/projects'
import { useModelGroups, type ModelGroup } from '@/api/modelGroups'
import { useSettingsStore } from '@/stores/settings'
import { useProjectState } from './data'
import { GroupHeading, useGroupEditor, useGroupOpen } from './groups'
import { UnavailablePopover, unavailableText, UnlistedProjects } from './ProjectNotices'
import { matchesSearch, MODEL_SORTS, sortProjects, sortLoraModels, type ModelSort } from './listing'
import { useModelSearch } from './search'
import {
  PROJECT_STATE_TONE,
  trainedModels,
  LORA_MODEL_PROBLEM_TEXT,
  loraModelProblem,
  type ProjectState,
  type Tone,
  type TrainedModel,
} from './state'
import { ToneText } from './ui'
import { ProjectRow, useModelActions, type ModelActions } from './useModelActions'

export type ModelKey = `project:${string}` | `lora:${string}`

export function projectStateText(t: TFunction, state: ProjectState): string {
  switch (state.kind) {
    case 'training':
      return t('page_models.state_training', { percent: state.percent })
    case 'preprocessing':
      return t('page_models.state_preprocessing')
    case 'transcribing':
      return t('page_models.state_transcribing')
    case 'downloading':
      return t('page_models.state_downloading')
    case 'trained':
      return t('page_models.state_trained', { step: state.step })
    case 'unusable':
      return t(LORA_MODEL_PROBLEM_TEXT[state.problem])
    case 'ready':
      return t('page_models.state_ready', { count: state.count })
    case 'untrained':
      return t('page_models.state_untrained', { count: state.count })
    case 'empty':
      return t('page_models.state_empty')
  }
}

/** Where an imported LoRA model comes from: the project it was saved from, or a file. */
export function loraModelSourceText(t: TFunction, loraModel: LoraModel): string {
  return loraModel.project_name
    ? t('page_models.saved_from', { name: loraModel.project_name })
    : t('page_models.model_pack')
}

/** The steps come first: a long name after them may be cut off. */
export function loraModelStateText(t: TFunction, loraModel: LoraModel): string {
  const step = loraModel.step ? t('page_models.steps_value', { step: loraModel.step }) : null
  const source = loraModelSourceText(t, loraModel)
  return step ? `${step} · ${source}` : source
}

interface ListProps {
  projects: readonly ProjectSummary[]
  loraModels: readonly LoraModel[]
  selected: string | undefined
  onSelect: (key: ModelKey) => void
  onCreate?: () => void
  /** The lists are still loading: an empty one says nothing yet. */
  loading?: boolean
}

/** The status line of an entry: its text, all of it on hover, and the dot that colours it. */
function StatusLine({ text, tone }: { text: string; tone?: Tone }) {
  return (
    <span className="text-[11.5px] font-semibold" title={text}>
      {tone ? (
        <ToneText tone={tone}>{text}</ToneText>
      ) : (
        <span className="block truncate text-muted">{text}</span>
      )}
    </span>
  )
}

/** An imported model: its line says where it came from, or why it cannot be used. */
function LoraModelItem({
  loraModel,
  active,
  actions,
  onSelect,
}: {
  loraModel: LoraModel
  active: boolean
  actions: ModelActions
  onSelect: () => void
}) {
  const { t } = useTranslation()
  const problem = loraModelProblem(loraModel)
  return (
    <ContextMenu
      trigger={
        <Item
          avatar={loraModelAvatar(loraModel)}
          muted
          active={active}
          onSelect={onSelect}
          status={problem ? t(LORA_MODEL_PROBLEM_TEXT[problem]) : loraModelStateText(t, loraModel)}
          tone={problem ? 'warn' : undefined}
        />
      }
    >
      {actions.loraModelRowItems(loraModel)}
    </ContextMenu>
  )
}

function ProjectItem({
  project,
  trained,
  active,
  actions,
  onSelect,
}: {
  project: ProjectSummary
  trained: Map<string, TrainedModel>
  active: boolean
  actions: ModelActions
  onSelect: () => void
}) {
  const { t } = useTranslation()
  const state = useProjectState(project, trained)
  return (
    <ProjectRow
      project={project}
      actions={actions}
      trigger={
        <Item
          avatar={projectAvatar(project)}
          active={active}
          onSelect={onSelect}
          status={projectStateText(t, state)}
          tone={PROJECT_STATE_TONE[state.kind]}
        />
      }
    />
  )
}

function Item({
  avatar,
  status,
  tone,
  active,
  muted,
  onSelect,
  ...menuTrigger
}: {
  avatar: AvatarSource
  status: string
  tone?: Tone
  active: boolean
  muted?: boolean
  onSelect: () => void
} & Omit<ComponentProps<'button'>, 'className'>) {
  return (
    <button
      {...menuTrigger}
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full min-w-0 shrink-0 items-center gap-[11px] rounded-[14px] border-0 px-2.5 py-[9px] text-left text-fg transition-colors',
        active ? 'bg-accent-soft' : 'bg-transparent hover:bg-fill data-popup-open:bg-fill',
      )}
    >
      <ModelAvatar source={avatar} muted={muted} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn('truncate text-[13.5px] font-bold', active && 'text-accent-soft-fg')}
          title={avatar.name}
        >
          {avatar.name}
        </span>
        <StatusLine text={status} tone={tone} />
      </span>
    </button>
  )
}

const unavailableAvatar = (project: UnavailableProject): AvatarSource => ({
  colourKey: project.id ?? project.location,
  name: project.name,
  owner: null,
  version: null,
})

/** A listed project whose folder is gone or unreadable: it opens what can be done about it. */
function UnavailableItem({ project }: { project: UnavailableProject }) {
  const { t } = useTranslation()
  return (
    <UnavailablePopover
      project={project}
      trigger={
        <button
          type="button"
          className="flex w-full min-w-0 shrink-0 items-center gap-[11px] rounded-[14px] border-0 bg-transparent px-2.5 py-[9px] text-left text-fg transition-colors hover:bg-fill"
        >
          <ModelAvatar source={unavailableAvatar(project)} muted />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[13.5px] font-bold text-muted" title={project.name}>
              {project.name}
            </span>
            <StatusLine text={t(unavailableText(project))} tone="warn" />
          </span>
        </button>
      }
    />
  )
}

type ListEntry =
  | { kind: 'project'; project: ProjectSummary }
  | { kind: 'unavailable'; project: UnavailableProject }
  | { kind: 'lora_model'; loraModel: LoraModel }

/** A part of the list: a category of the user's, or the models in none. */
interface ListSection {
  id: string
  label: string
  /** The category, which its heading can rename and delete. */
  group?: ModelGroup
  entries: ListEntry[]
  /** How many there are without the search. */
  total: number
  empty: string
}

/** The projects and imported models the search finds, in the chosen order and their
 * categories. Without categories there are the two parts trained here and imported. */
function useListing(projects: readonly ProjectSummary[], loraModels: readonly LoraModel[]) {
  const { t } = useTranslation()
  const query = useModelSearch((state) => state.query)
  const sort = useSettingsStore((state) => state.modelSort)
  const { data: tasks } = useQuery(taskListQuery())
  const { data: notices } = useQuery(projectNoticesQuery())
  const { groups, members } = useModelGroups()
  const trained = trainedModels(loraModels)
  const imported = loraModels.filter((loraModel) => loraModel.source === 'imported')
  const unavailable = notices?.unavailable ?? []
  const groupOf = (id: string | null) => (id ? (members[id] ?? null) : null)

  const section = (
    group: string | null,
    kinds: readonly ListEntry['kind'][],
  ): Pick<ListSection, 'entries' | 'total'> => {
    const own = {
      project: projects.filter((item) => groupOf(item.id) === group),
      unavailable: unavailable.filter((item) => groupOf(item.id) === group),
      lora_model: imported.filter((item) => groupOf(item.id) === group),
    }
    const found = <T extends { name: string }>(items: T[]) =>
      items.filter((item) => matchesSearch(item.name, query))
    const entries: ListEntry[] = [
      ...sortProjects(found(own.project), sort, trained, tasks).map(
        (project) => ({ kind: 'project', project }) as const,
      ),
      ...found(own.unavailable).map((project) => ({ kind: 'unavailable', project }) as const),
      ...sortLoraModels(found(own.lora_model), sort).map(
        (loraModel) => ({ kind: 'lora_model', loraModel }) as const,
      ),
    ]
    return {
      entries: entries.filter((entry) => kinds.includes(entry.kind)),
      total: kinds.reduce((sum, kind) => sum + own[kind].length, 0),
    }
  }

  const sections: ListSection[] = [
    ...groups.map((group) => ({
      id: group.id,
      label: group.name,
      group,
      empty: t('page_models.group_empty'),
      ...section(group.id, ['project', 'unavailable', 'lora_model']),
    })),
    {
      id: 'trained',
      label: t('page_models.trained_here'),
      empty: t('page_models.no_projects'),
      ...section(null, ['project', 'unavailable']),
    },
    {
      id: 'imported',
      label: t('page_models.imported'),
      empty: t('page_models.no_imported'),
      ...section(null, ['lora_model']),
    },
  ]
  const grouped = groups.length > 0
  const unlisted = query.trim() ? [] : (notices?.unlisted ?? [])
  return {
    searching: query.trim() !== '',
    trained,
    grouped,
    // With everything in categories, the parts for the rest have nothing to say.
    sections: sections.filter(
      (part) =>
        !grouped || part.group || part.total > 0 || (part.id === 'trained' && unlisted.length > 0),
    ),
    unlisted,
  }
}

const SORT_LABEL = {
  recent: 'page_models.sort_recent',
  name: 'page_models.sort_name',
  steps: 'page_models.sort_steps',
  status: 'page_models.sort_status',
} as const

/** The order of the list, chosen from a menu that also makes a category; the choice is kept
 * between sessions. */
function SortMenu({ onCreateGroup }: { onCreateGroup: () => void }) {
  const { t } = useTranslation()
  const sort = useSettingsStore((state) => state.modelSort)
  const setSort = useSettingsStore((state) => state.setModelSort)
  return (
    <Menu
      align="end"
      trigger={
        <button
          type="button"
          aria-label={t('page_models.sort_label', { order: t(SORT_LABEL[sort]) })}
          title={t('page_models.sort_label', { order: t(SORT_LABEL[sort]) })}
          className="flex size-[34px] shrink-0 items-center justify-center rounded-control border-0 bg-field p-0 text-muted hover:text-fg"
        >
          <ArrowSort16Regular aria-hidden />
        </button>
      }
    >
      <MenuGroup label={t('page_models.sort_title')}>
        <MenuRadioGroup value={sort} onValueChange={(value: ModelSort) => setSort(value)}>
          {MODEL_SORTS.map((key) => (
            <MenuRadioItem key={key} value={key}>
              {t(SORT_LABEL[key])}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuGroup>
      <MenuSeparator />
      <MenuItem onClick={onCreateGroup}>{t('page_models.group_new')}</MenuItem>
    </Menu>
  )
}

/** The search field of the list: Esc clears it. */
function SearchField({ className }: { className?: string }) {
  const { t } = useTranslation()
  const query = useModelSearch((state) => state.query)
  const setQuery = useModelSearch((state) => state.setQuery)
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && query) {
      event.stopPropagation()
      setQuery('')
    }
  }
  return (
    <span className={cn('relative flex min-w-0 flex-1 items-center', className)}>
      <Search16Regular aria-hidden className="pointer-events-none absolute left-2.5 text-muted" />
      <input
        type="search"
        aria-label={t('page_models.search')}
        placeholder={t('page_models.search')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={keyDown}
        className="h-[34px] w-full min-w-0 rounded-control border-0 bg-field pr-7 pl-8 text-[13px] font-medium text-fg outline-none placeholder:text-faint focus-visible:shadow-[inset_0_0_0_1.5px_var(--accent)] [&::-webkit-search-cancel-button]:hidden"
      />
      {query && (
        <button
          type="button"
          aria-label={t('page_models.search_clear')}
          onClick={() => setQuery('')}
          className="absolute right-1.5 flex size-5 items-center justify-center rounded-pill border-0 bg-transparent p-0 text-muted hover:bg-fill-strong hover:text-fg"
        >
          <Dismiss12Regular aria-hidden />
        </button>
      )}
    </span>
  )
}

/** A part of the list. Categories make the parts close; a search opens them all. */
function Section({
  section,
  searching,
  closable,
  actions,
  first,
  hideEmpty,
  children,
}: {
  section: ListSection
  searching: boolean
  closable: boolean
  actions?: ReactNode
  first: boolean
  /** Say nothing about a part without models. */
  hideEmpty?: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const [open, toggle] = useGroupOpen(section.id)
  const shown = open || !closable || searching
  const found = section.entries.length
  if (hideEmpty && found === 0) return null
  return (
    <div role="group" aria-label={section.label} className="flex shrink-0 flex-col gap-1">
      <GroupHeading
        label={section.label}
        note={
          searching
            ? t('page_models.found_count', { found, total: section.total })
            : closable
              ? section.total
              : undefined
        }
        open={shown}
        onToggle={closable && !searching ? toggle : undefined}
        actions={actions}
        className={cn('min-h-6 pb-0.5', !first && (closable ? 'pt-1.5' : 'pt-3'))}
      />
      {shown && children}
    </div>
  )
}

/** What the heading of a category offers. */
function GroupMenu({
  group,
  editor,
}: {
  group: ModelGroup
  editor: Record<'rename' | 'remove', (group: ModelGroup) => unknown>
}) {
  const { t } = useTranslation()
  return (
    <Menu
      align="end"
      trigger={
        <button
          type="button"
          aria-label={t('page_models.group_actions', { name: group.name })}
          className="flex size-6 shrink-0 items-center justify-center rounded-control-sm border-0 bg-transparent p-0 text-muted hover:bg-fill hover:text-fg"
        >
          <MoreHorizontal16Regular aria-hidden />
        </button>
      }
    >
      <MenuItem onClick={() => void editor.rename(group)}>{t('page_models.group_rename')}</MenuItem>
      <MenuItem onClick={() => void editor.remove(group)}>{t('page_models.group_delete')}</MenuItem>
    </Menu>
  )
}

/** The 236px column of models: those trained here (projects) and those imported. */
export function ModelList({
  projects: allProjects,
  loraModels,
  selected,
  onSelect,
  onCreate,
  loading = false,
}: ListProps) {
  const { t } = useTranslation()
  const { searching, trained, grouped, sections, unlisted } = useListing(allProjects, loraModels)
  const editor = useGroupEditor()
  const actions = useModelActions()
  return (
    <aside
      aria-label={t('page_models.list_label')}
      className="flex w-[236px] min-h-0 shrink-0 flex-col gap-1 pt-1"
    >
      <div className="flex items-center gap-2 pr-1 pb-2 pl-1.5">
        <h1 className="m-0 min-w-0 flex-1 truncate font-display text-[21px] leading-9 font-extrabold">
          {t('page_models.title')}
        </h1>
        {onCreate && (
          <Button variant="primary" size="pill" className="h-[30px] px-3" onClick={onCreate}>
            <Add16Regular aria-hidden />
            {t('page_models.new')}
          </Button>
        )}
      </div>
      <div className="flex items-center gap-1.5 pr-1 pb-2 pl-1">
        <SearchField />
        <SortMenu onCreateGroup={editor.create} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {sections.map((section, index) => (
          <Section
            key={section.id}
            section={section}
            searching={searching}
            closable={grouped}
            first={index === 0}
            actions={section.group && <GroupMenu group={section.group} editor={editor} />}
          >
            {section.entries.length === 0 && !searching && !loading && (
              <p className="m-0 px-2.5 text-xs text-muted">{section.empty}</p>
            )}
            {section.entries.map((entry) => {
              switch (entry.kind) {
                case 'project': {
                  const { project } = entry
                  return (
                    <ProjectItem
                      key={project.id}
                      project={project}
                      trained={trained}
                      active={selected === `project:${project.id}`}
                      actions={actions}
                      onSelect={() => onSelect(`project:${project.id}`)}
                    />
                  )
                }
                case 'unavailable':
                  return <UnavailableItem key={entry.project.location} project={entry.project} />
                case 'lora_model': {
                  const { loraModel } = entry
                  return (
                    <LoraModelItem
                      key={loraModel.id}
                      loraModel={loraModel}
                      active={selected === `lora:${loraModel.id}`}
                      actions={actions}
                      onSelect={() => onSelect(`lora:${loraModel.id}`)}
                    />
                  )
                }
              }
            })}
            {section.id === 'trained' && <UnlistedProjects projects={unlisted} />}
          </Section>
        ))}
        {searching && sections.every((section) => section.entries.length === 0) && (
          <p className="m-0 px-2.5 text-xs text-muted">{t('page_models.no_match')}</p>
        )}
      </div>
      {editor.dialog}
      {actions.dialog}
    </aside>
  )
}

/** The list as a popover, for a page too narrow for the column. A popover rather than a menu,
 * since a menu does not let a search field inside it keep the keyboard. */
export function ModelMenu({
  projects: allProjects,
  loraModels,
  selected,
  onSelect,
  onCreate,
}: ListProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { searching, grouped, sections, unlisted } = useListing(allProjects, loraModels)
  const editor = useGroupEditor()
  const choose = (key: ModelKey) => {
    setOpen(false)
    onSelect(key)
  }
  /** The dialog of `action` takes the place of the list. */
  const instead =
    <Args extends unknown[]>(action: (...args: Args) => unknown) =>
    (...args: Args) => {
      setOpen(false)
      void action(...args)
    }
  const groupActions = { rename: instead(editor.rename), remove: instead(editor.remove) }
  const actions = useModelActions(() => setOpen(false))
  const row = cn(
    LIST_ITEM,
    'w-full gap-2 border-0 bg-transparent text-left text-fg hover:bg-accent-soft data-popup-open:bg-accent-soft',
  )
  const item = (key: ModelKey, avatar: AvatarSource, muted?: boolean) => (
    <button
      type="button"
      aria-current={selected === key ? 'page' : undefined}
      onClick={() => choose(key)}
      className={cn(row, selected === key && 'font-bold text-accent-text')}
    >
      <ModelAvatar source={avatar} size={20} muted={muted} />
      <span className="min-w-0 truncate" title={avatar.name}>
        {avatar.name}
      </span>
    </button>
  )
  return (
    <>
      <Popover
        open={open}
        onOpenChange={setOpen}
        aria-label={t('page_models.list_label')}
        className="flex w-80 flex-col gap-0.5 p-[5px]"
        trigger={
          <Button size="pill" title={t('page_models.list_label')}>
            {t('page_models.all_models')}
            <ChevronDown16Regular aria-hidden />
          </Button>
        }
      >
        <div className="flex gap-1.5 p-1 pb-1.5">
          <SearchField />
          <SortMenu onCreateGroup={instead(editor.create)} />
        </div>
        {sections.map((section, index) => (
          <Section
            key={section.id}
            section={section}
            searching={searching}
            closable={grouped}
            first={index === 0}
            hideEmpty={section.id !== 'trained' && !(searching ? section.total > 0 : section.group)}
            actions={section.group && <GroupMenu group={section.group} editor={groupActions} />}
          >
            {section.group && section.entries.length === 0 && !searching && (
              <p className="m-0 px-2.5 pb-1 text-xs text-muted">{section.empty}</p>
            )}
            {section.entries.map((entry) => {
              switch (entry.kind) {
                case 'project':
                  return (
                    <ProjectRow
                      key={entry.project.id}
                      project={entry.project}
                      actions={actions}
                      trigger={item(`project:${entry.project.id}`, projectAvatar(entry.project))}
                    />
                  )
                case 'unavailable': {
                  const { project } = entry
                  return (
                    <UnavailablePopover
                      key={project.location}
                      project={project}
                      trigger={
                        <button type="button" className={row}>
                          <ModelAvatar source={unavailableAvatar(project)} size={20} muted />
                          <span className="min-w-0 flex-1 truncate" title={project.name}>
                            {project.name}
                          </span>
                          <span className="shrink-0 text-[11.5px] font-semibold">
                            <ToneText tone="warn">{t(unavailableText(project))}</ToneText>
                          </span>
                        </button>
                      }
                    />
                  )
                }
                case 'lora_model':
                  return (
                    <ContextMenu
                      key={entry.loraModel.id}
                      trigger={item(
                        `lora:${entry.loraModel.id}`,
                        loraModelAvatar(entry.loraModel),
                        true,
                      )}
                    >
                      {actions.loraModelRowItems(entry.loraModel)}
                    </ContextMenu>
                  )
              }
            })}
            {section.id === 'trained' && <UnlistedProjects projects={unlisted} />}
          </Section>
        ))}
        {searching && sections.every((section) => section.entries.length === 0) && (
          <p className="m-0 px-2.5 py-1 text-xs text-muted">{t('page_models.no_match')}</p>
        )}
        {onCreate && <div className="mx-2 my-1 h-px shrink-0 bg-fill-strong" />}
        {onCreate && (
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              onCreate()
            }}
            className={cn(
              LIST_ITEM,
              'w-full border-0 bg-transparent text-left text-fg hover:bg-accent-soft',
            )}
          >
            {t('page_models.new_model')}
          </button>
        )}
      </Popover>
      {editor.dialog}
      {actions.dialog}
    </>
  )
}
