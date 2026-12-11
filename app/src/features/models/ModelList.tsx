import { Add16Regular, ChevronDown16Regular } from '@fluentui/react-icons'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Voice } from '@/api/models'
import type { ProjectSummary } from '@/api/projects'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Menu, MenuGroup, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { useProjectState } from './data'
import {
  PROJECT_STATE_TONE,
  trainedModels,
  VOICE_PROBLEM_TEXT,
  voiceProblem,
  type ProjectState,
  type TrainedModel,
} from './state'
import { Avatar, ToneText } from './ui'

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
      id={project.id}
      name={project.name}
      active={active}
      onSelect={onSelect}
      line={<ToneText tone={PROJECT_STATE_TONE[state.kind]}>{projectStateText(t, state)}</ToneText>}
    />
  )
}

function Item({
  id,
  name,
  line,
  active,
  muted,
  onSelect,
}: {
  id: string
  name: string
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
        'flex w-full min-w-0 shrink-0 items-center gap-2.5 rounded-[11px] border-0 px-2.5 py-[9px] text-left text-fg transition-colors',
        active ? 'bg-surface shadow-pill' : 'bg-transparent hover:bg-surface/60',
      )}
    >
      <Avatar id={id} name={name} muted={muted} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13.5px] font-bold" title={name}>
          {name}
        </span>
        <span className="text-[11.5px] font-semibold">{line}</span>
      </span>
    </button>
  )
}

/** The 264px column of models: those trained here (projects) and those imported. */
export function ModelList({ projects, voices, selected, onSelect, onCreate }: ListProps) {
  const { t } = useTranslation()
  const trained = trainedModels(voices)
  const imported = voices.filter((voice) => voice.source === 'imported')
  return (
    <aside
      aria-label={t('page_models.list_label')}
      className="flex w-[248px] min-h-0 shrink-0 flex-col gap-1.5 pr-3"
    >
      <div className="flex items-center gap-2 px-1 pb-2.5">
        <h1 className="m-0 min-w-0 flex-1 truncate text-2xl leading-9 font-black">
          {t('page_models.title')}
        </h1>
        <Button variant="primary" size="pill" className="h-8" onClick={onCreate}>
          <Add16Regular aria-hidden />
          {t('page_models.new')}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
        <div className="px-2 py-1 text-xs font-bold text-muted">
          {t('page_models.trained_here')}
        </div>
        {projects.length === 0 && (
          <p className="m-0 px-2 text-xs text-muted">{t('page_models.no_projects')}</p>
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
        <div className="px-2 pt-3.5 pb-1 text-xs font-bold text-muted">
          {t('page_models.imported')}
        </div>
        {imported.length === 0 && (
          <p className="m-0 px-2 text-xs text-muted">{t('page_models.no_imported')}</p>
        )}
        {imported.map((voice) => (
          <Item
            key={voice.id}
            id={voice.id}
            name={voice.name}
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
        <Button size="pill" className="bg-surface shadow-pill">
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
