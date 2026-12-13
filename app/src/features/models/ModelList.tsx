import { Add16Regular, ChevronDown16Regular } from '@fluentui/react-icons'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Voice } from '@/api/models'
import type { ProjectSummary } from '@/api/projects'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Menu, MenuGroup, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { projectAvatar, voiceAvatar, type AvatarSource } from '@/features/avatars/avatar'
import { ModelAvatar } from '@/features/avatars/ModelAvatar'
import { useProjectState } from './data'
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

/** The 236px column of models: those trained here (projects) and those imported. */
export function ModelList({
  projects,
  voices,
  selected,
  onSelect,
  onCreate,
  loading = false,
}: ListProps) {
  const { t } = useTranslation()
  const trained = trainedModels(voices)
  const imported = voices.filter((voice) => voice.source === 'imported')
  return (
    <aside
      aria-label={t('page_models.list_label')}
      className="flex w-[222px] min-h-0 shrink-0 flex-col gap-1 pt-1"
    >
      <div className="flex items-center gap-2 pr-1 pb-3 pl-1.5">
        <h1 className="m-0 min-w-0 flex-1 truncate font-display text-[21px] leading-9 font-extrabold">
          {t('page_models.title')}
        </h1>
        <Button variant="primary" size="pill" className="h-[30px] px-3" onClick={onCreate}>
          <Add16Regular aria-hidden />
          {t('page_models.new')}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        <div className="px-2.5 py-1 text-xs font-bold text-muted">
          {t('page_models.trained_here')}
        </div>
        {projects.length === 0 && !loading && (
          <p className="m-0 px-2.5 text-xs text-muted">{t('page_models.no_projects')}</p>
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
        <div className="px-2.5 pt-4 pb-1 text-xs font-bold text-muted">
          {t('page_models.imported')}
        </div>
        {imported.length === 0 && !loading && (
          <p className="m-0 px-2.5 text-xs text-muted">{t('page_models.no_imported')}</p>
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

/** The list as a menu, for a page too narrow for the column. */
export function ModelMenu({ projects, voices, selected, onSelect, onCreate }: ListProps) {
  const { t } = useTranslation()
  const imported = voices.filter((voice) => voice.source === 'imported')
  return (
    <Menu
      trigger={
        <Button size="pill">
          {t('page_models.all_models')}
          <ChevronDown16Regular aria-hidden />
        </Button>
      }
    >
      <MenuGroup label={t('page_models.trained_here')}>
        {projects.map((project) => (
          <MenuItem
            key={project.id}
            onClick={() => onSelect(`project:${project.id}`)}
            className={cn(selected === `project:${project.id}` && 'font-bold text-accent-text')}
          >
            <span className="max-w-72 truncate">{project.name}</span>
          </MenuItem>
        ))}
      </MenuGroup>
      {imported.length > 0 && (
        <MenuGroup label={t('page_models.imported')}>
          {imported.map((voice) => (
            <MenuItem
              key={voice.id}
              onClick={() => onSelect(`voice:${voice.id}`)}
              className={cn(selected === `voice:${voice.id}` && 'font-bold text-accent-text')}
            >
              <span className="max-w-72 truncate">{voice.name}</span>
            </MenuItem>
          ))}
        </MenuGroup>
      )}
      <MenuSeparator />
      <MenuItem onClick={onCreate}>{t('page_models.new_model')}</MenuItem>
    </Menu>
  )
}
