import {
  Add16Regular,
  ArrowSort16Regular,
  ChevronDown16Regular,
  Dismiss12Regular,
  Search16Regular,
} from '@fluentui/react-icons'
import { useQuery } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Voice } from '@/api/voices'
import type { ProjectSummary, UnavailableProject } from '@/api/projects'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Menu, MenuGroup, MenuRadioGroup, MenuRadioItem } from '@/components/ui/menu'
import { Popover } from '@/components/ui/popover'
import { LIST_ITEM } from '@/components/ui/popup'
import { projectAvatar, voiceAvatar, type AvatarSource } from '@/features/avatars/avatar'
import { ModelAvatar } from '@/features/avatars/ModelAvatar'
import { projectNoticesQuery, taskListQuery } from '@/api/projects'
import { useSettingsStore } from '@/stores/settings'
import { useProjectState } from './data'
import { UnavailablePopover, unavailableText, UnlistedProjects } from './ProjectNotices'
import { matchesSearch, MODEL_SORTS, sortProjects, sortVoices, type ModelSort } from './listing'
import { useModelSearch } from './search'
import {
  PROJECT_STATE_TONE,
  trainedModels,
  VOICE_PROBLEM_TEXT,
  voiceProblem,
  type ProjectState,
  type TrainedModel,
} from './state'
import { ToneText } from './ui'

export type ModelKey = `project:${string}` | `voice:${string}`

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
      return t(VOICE_PROBLEM_TEXT[state.problem])
    case 'ready':
      return t('page_models.state_ready', { count: state.count })
    case 'untrained':
      return t('page_models.state_untrained', { count: state.count })
    case 'empty':
      return t('page_models.state_empty')
  }
}

export function voiceStateText(t: TFunction, voice: Voice): string {
  const step = voice.step ? t('page_models.steps_value', { step: voice.step }) : null
  const source = voice.project_name
    ? t('page_models.saved_from', { name: voice.project_name })
    : t('page_models.model_pack')
  return step ? `${source} · ${step}` : source
}

interface ListProps {
  projects: readonly ProjectSummary[]
  voices: readonly Voice[]
  selected: string | undefined
  onSelect: (key: ModelKey) => void
  onCreate: () => void
  /** The lists are still loading: an empty one says nothing yet. */
  loading?: boolean
}

/** The status line of an imported model: where it came from, or why it cannot be used. */
function VoiceLine({ voice }: { voice: Voice }) {
  const { t } = useTranslation()
  const problem = voiceProblem(voice)
  return problem ? (
    <ToneText tone="warn">{t(VOICE_PROBLEM_TEXT[problem])}</ToneText>
  ) : (
    <span className="block truncate text-muted">{voiceStateText(t, voice)}</span>
  )
}

function ProjectItem({
  project,
  trained,
  active,
  onSelect,
}: {
  project: ProjectSummary
  trained: Map<string, TrainedModel>
  active: boolean
  onSelect: () => void
}) {
  const { t } = useTranslation()
  const state = useProjectState(project, trained)
  return (
    <Item
      avatar={projectAvatar(project)}
      active={active}
      onSelect={onSelect}
      line={<ToneText tone={PROJECT_STATE_TONE[state.kind]}>{projectStateText(t, state)}</ToneText>}
    />
  )
}

function Item({
  avatar,
  line,
  active,
  muted,
  onSelect,
}: {
  avatar: AvatarSource
  line: ReactNode
  active: boolean
  muted?: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full min-w-0 shrink-0 items-center gap-[11px] rounded-[14px] border-0 px-2.5 py-[9px] text-left text-fg transition-colors',
        active ? 'bg-accent-soft' : 'bg-transparent hover:bg-fill',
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
        <span className="text-[11.5px] font-semibold">{line}</span>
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
            <span className="text-[11.5px] font-semibold">
              <ToneText tone="warn">{t(unavailableText(project))}</ToneText>
            </span>
          </span>
        </button>
      }
    />
  )
}

/** The projects and imported models the search finds, in the chosen order, and how many
 * there are in all. */
function useListing(projects: readonly ProjectSummary[], voices: readonly Voice[]) {
  const query = useModelSearch((state) => state.query)
  const sort = useSettingsStore((state) => state.modelSort)
  const { data: tasks } = useQuery(taskListQuery())
  const { data: notices } = useQuery(projectNoticesQuery())
  const trained = trainedModels(voices)
  const imported = voices.filter((voice) => voice.source === 'imported')
  return {
    query,
    trained,
    projects: sortProjects(
      projects.filter((project) => matchesSearch(project.name, query)),
      sort,
      trained,
      tasks,
    ),
    unavailable: (notices?.unavailable ?? []).filter((project) =>
      matchesSearch(project.name, query),
    ),
    unlisted: query.trim() ? [] : (notices?.unlisted ?? []),
    imported: sortVoices(
      imported.filter((voice) => matchesSearch(voice.name, query)),
      sort,
    ),
    totals: {
      projects: projects.length + (notices?.unavailable.length ?? 0),
      imported: imported.length,
    },
  }
}

const SORT_LABEL = {
  recent: 'page_models.sort_recent',
  name: 'page_models.sort_name',
  steps: 'page_models.sort_steps',
  status: 'page_models.sort_status',
} as const

/** The order of the list, chosen from a menu; the choice is kept between sessions. */
function SortMenu() {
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

/** A group's heading; while searching it says how many of the group match. */
function GroupLabel({
  label,
  found,
  total,
  searching,
  className,
}: {
  label: string
  found: number
  total: number
  searching: boolean
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <div className={cn('flex gap-1.5 px-2.5 text-xs font-bold text-muted', className)}>
      <span className="min-w-0 truncate">{label}</span>
      {searching && (
        <span className="shrink-0 font-semibold">
          {t('page_models.found_count', { found, total })}
        </span>
      )}
    </div>
  )
}

/** The 236px column of models: those trained here (projects) and those imported. */
export function ModelList({
  projects: allProjects,
  voices,
  selected,
  onSelect,
  onCreate,
  loading = false,
}: ListProps) {
  const { t } = useTranslation()
  const { query, trained, projects, unavailable, unlisted, imported, totals } = useListing(
    allProjects,
    voices,
  )
  const searching = query.trim() !== ''
  return (
    <aside
      aria-label={t('page_models.list_label')}
      className="flex w-[222px] min-h-0 shrink-0 flex-col gap-1 pt-1"
    >
      <div className="flex items-center gap-2 pr-1 pb-2 pl-1.5">
        <h1 className="m-0 min-w-0 flex-1 truncate font-display text-[21px] leading-9 font-extrabold">
          {t('page_models.title')}
        </h1>
        <Button variant="primary" size="pill" className="h-[30px] px-3" onClick={onCreate}>
          <Add16Regular aria-hidden />
          {t('page_models.new')}
        </Button>
      </div>
      <div className="flex items-center gap-1.5 pr-1 pb-2 pl-1">
        <SearchField />
        <SortMenu />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        <GroupLabel
          label={t('page_models.trained_here')}
          found={projects.length + unavailable.length}
          total={totals.projects}
          searching={searching}
          className="py-1"
        />
        {projects.length + unavailable.length === 0 && !loading && (
          <p className="m-0 px-2.5 text-xs text-muted">
            {t(
              searching && totals.projects > 0 ? 'page_models.no_match' : 'page_models.no_projects',
            )}
          </p>
        )}
        {projects.map((project) => (
          <ProjectItem
            key={project.id}
            project={project}
            trained={trained}
            active={selected === `project:${project.id}`}
            onSelect={() => onSelect(`project:${project.id}`)}
          />
        ))}
        {unavailable.map((project) => (
          <UnavailableItem key={project.location} project={project} />
        ))}
        <UnlistedProjects projects={unlisted} />
        <GroupLabel
          label={t('page_models.imported')}
          found={imported.length}
          total={totals.imported}
          searching={searching}
          className="pt-4 pb-1"
        />
        {imported.length === 0 && !loading && (
          <p className="m-0 px-2.5 text-xs text-muted">
            {t(
              searching && totals.imported > 0 ? 'page_models.no_match' : 'page_models.no_imported',
            )}
          </p>
        )}
        {imported.map((voice) => (
          <Item
            key={voice.id}
            avatar={voiceAvatar(voice)}
            muted
            active={selected === `voice:${voice.id}`}
            onSelect={() => onSelect(`voice:${voice.id}`)}
            line={<VoiceLine voice={voice} />}
          />
        ))}
      </div>
    </aside>
  )
}

/** The list as a popover, for a page too narrow for the column. A popover rather than a menu,
 * since a menu does not let a search field inside it keep the keyboard. */
export function ModelMenu({
  projects: allProjects,
  voices,
  selected,
  onSelect,
  onCreate,
}: ListProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { query, projects, unavailable, unlisted, imported, totals } = useListing(
    allProjects,
    voices,
  )
  const searching = query.trim() !== ''
  const choose = (key: ModelKey) => {
    setOpen(false)
    onSelect(key)
  }
  const item = (key: ModelKey, avatar: AvatarSource, muted?: boolean) => (
    <button
      key={key}
      type="button"
      aria-current={selected === key ? 'page' : undefined}
      onClick={() => choose(key)}
      className={cn(
        LIST_ITEM,
        'w-full gap-2 border-0 bg-transparent text-left text-fg hover:bg-accent-soft',
        selected === key && 'font-bold text-accent-text',
      )}
    >
      <ModelAvatar source={avatar} size={20} muted={muted} />
      <span className="min-w-0 truncate" title={avatar.name}>
        {avatar.name}
      </span>
    </button>
  )
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      aria-label={t('page_models.list_label')}
      className="flex w-80 flex-col gap-0.5 p-[5px]"
      trigger={
        <Button size="pill">
          {t('page_models.all_models')}
          <ChevronDown16Regular aria-hidden />
        </Button>
      }
    >
      <div className="flex gap-1.5 p-1 pb-1.5">
        <SearchField />
        <SortMenu />
      </div>
      <GroupLabel
        label={t('page_models.trained_here')}
        found={projects.length + unavailable.length}
        total={totals.projects}
        searching={searching}
        className="pt-1.5 pb-1"
      />
      {projects.map((project) => item(`project:${project.id}`, projectAvatar(project)))}
      {unavailable.map((project) => (
        <UnavailableItem key={project.location} project={project} />
      ))}
      <UnlistedProjects projects={unlisted} />
      {(imported.length > 0 || (searching && totals.imported > 0)) && (
        <GroupLabel
          label={t('page_models.imported')}
          found={imported.length}
          total={totals.imported}
          searching={searching}
          className="pt-2.5 pb-1"
        />
      )}
      {imported.map((voice) => item(`voice:${voice.id}`, voiceAvatar(voice), true))}
      {searching && projects.length + unavailable.length + imported.length === 0 && (
        <p className="m-0 px-2.5 py-1 text-xs text-muted">{t('page_models.no_match')}</p>
      )}
      <div className="mx-2 my-1 h-px shrink-0 bg-fill-strong" />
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
    </Popover>
  )
}
