import { Checkmark16Regular, ChevronDown16Regular, Search16Regular } from '@fluentui/react-icons'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DEFAULT_VOICE, type Voice } from '@/api/generation'
import { translateMessage, isMessage } from '@/api/messages'
import { useVoiceGroups } from '@/api/voiceGroups'
import { cn } from '@/components/ui/cn'
import { Popover } from '@/components/ui/popover'
import { voiceAvatar, type AvatarSource } from '@/features/avatars/avatar'
import { ModelAvatar } from '@/features/avatars/ModelAvatar'
import { GroupHeading, useGroupOpen } from '@/features/models/groups'
import { defaultAvatar, voiceDetail } from './format'
import { voiceSections, type VoiceSection } from './voiceSections'

function Option({
  avatar,
  detail,
  problem,
  selected,
  onSelect,
}: {
  avatar: AvatarSource
  detail: string
  problem?: string
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={problem !== undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full min-w-0 items-center gap-2.5 rounded-card border-0 px-2 py-1.5 text-left text-fg',
        'enabled:hover:bg-accent-soft disabled:opacity-60',
        selected ? 'bg-accent-soft' : 'bg-transparent',
      )}
    >
      <ModelAvatar source={avatar} size={32} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-bold" title={avatar.name}>
          {avatar.name}
        </span>
        {(problem ?? detail) && (
          <span
            className={cn(
              'truncate text-[11.5px] font-medium',
              problem ? 'text-danger-text' : 'text-muted',
            )}
            title={problem ?? detail}
          >
            {problem ?? detail}
          </span>
        )}
      </span>
      {selected && <Checkmark16Regular aria-hidden className="shrink-0 text-accent-text" />}
    </button>
  )
}

/** A part of the list; with categories each part can be closed. */
function Section({
  section,
  closable,
  children,
}: {
  section: VoiceSection
  closable: boolean
  children: ReactNode
}) {
  const [open, toggle] = useGroupOpen(section.id)
  return (
    <div role="group" aria-label={section.label} className="shrink-0">
      <GroupHeading
        label={section.label}
        note={closable ? section.voices.length : undefined}
        open={open || !closable}
        onToggle={closable ? toggle : undefined}
        className="px-2! pt-2.5 pb-1"
      />
      {(open || !closable) && children}
    </div>
  )
}

export function VoicePicker({
  voices,
  voiceId,
  onSelect,
}: {
  voices: readonly Voice[]
  voiceId: string
  onSelect: (voiceId: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const groups = useVoiceGroups()
  const voice = voices.find((item) => item.id === voiceId)
  const name = voice?.name ?? t('page_generate.default_voice')
  const detail = voice ? voiceDetail(t, voice) : t('page_generate.default_voice_detail')

  const select = (id: string) => {
    onSelect(id)
    setOpen(false)
  }

  const problem = (item: Voice) =>
    !item.base_id && isMessage(item.base_problem)
      ? translateMessage(t, item.base_problem)
      : undefined

  const sections = voiceSections(t, voices, groups, query)
  const found = sections.flatMap((section) => section.voices)

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setQuery('')
        setOpen(next)
      }}
      aria-label={t('page_generate.choose_voice')}
      className="w-[320px] p-2"
      trigger={
        <button
          type="button"
          aria-label={t('page_generate.choose_voice')}
          className="flex h-11 max-w-[320px] min-w-0 items-center gap-2.5 rounded-pill border-0 bg-fill pr-3.5 pl-1.5"
        >
          <ModelAvatar source={voice ? voiceAvatar(voice) : defaultAvatar(name)} size={32} />
          <span className="flex min-w-0 flex-col items-start">
            <span className="max-w-full truncate text-sm font-bold text-fg" title={name}>
              {name}
            </span>
            <span className="max-w-full truncate text-[11.5px] font-medium text-muted">
              {detail}
            </span>
          </span>
          <ChevronDown16Regular aria-hidden className="shrink-0 text-muted" />
        </button>
      }
    >
      <label className="mb-1 flex h-[34px] shrink-0 items-center gap-1.5 rounded-control bg-fill px-2.5 text-muted">
        <Search16Regular aria-hidden className="shrink-0" />
        <input
          type="search"
          value={query}
          aria-label={t('page_generate.search_voices')}
          placeholder={t('page_generate.search_voices')}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const only = found.filter((item) => problem(item) === undefined)
            if (event.key === 'Enter' && query.trim() && only[0]) select(only[0].id)
            if (event.key === 'Escape' && query) {
              event.stopPropagation()
              setQuery('')
            }
          }}
          className="w-full min-w-0 border-0 bg-transparent text-[13px] font-medium text-fg outline-none placeholder:text-faint [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
      <div className="scrollbar-clear-corner flex max-h-[min(420px,60vh)] min-h-0 flex-col overflow-y-auto">
        {!query.trim() && (
          <Option
            avatar={defaultAvatar(t('page_generate.default_voice'))}
            detail={t('page_generate.default_voice_detail')}
            selected={!voice}
            onSelect={() => select(DEFAULT_VOICE)}
          />
        )}
        {sections.map((section) => (
          <Section
            key={section.id}
            section={section}
            closable={groups.groups.length > 0 && !query.trim()}
          >
            {section.voices.map((item) => (
              <Option
                key={item.id}
                avatar={voiceAvatar(item)}
                detail={voiceDetail(t, item)}
                problem={problem(item)}
                selected={item.id === voiceId}
                onSelect={() => select(item.id)}
              />
            ))}
          </Section>
        ))}
        {found.length === 0 && query.trim() && (
          <p className="m-0 px-2 py-3 text-center text-xs text-muted">
            {t('page_generate.no_match')}
          </p>
        )}
      </div>
    </Popover>
  )
}
