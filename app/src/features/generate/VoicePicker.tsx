import { Checkmark16Regular, ChevronDown16Regular } from '@fluentui/react-icons'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEFAULT_VOICE, type Voice } from '@/api/generation'
import { translateMessage, isMessage } from '@/api/messages'
import { cn } from '@/components/ui/cn'
import { Popover } from '@/components/ui/popover'
import { avatarColor, initial, voiceDetail } from './format'

function Avatar({ id, name }: { id: string; name: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-full font-display text-[13px] font-extrabold text-white',
        avatarColor(id),
      )}
    >
      {initial(name)}
    </span>
  )
}

function Option({
  id,
  name,
  detail,
  problem,
  selected,
  onSelect,
}: {
  id: string
  name: string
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
      <Avatar id={id} name={name} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-bold" title={name}>
          {name}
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

  const groups = [
    { label: t('page_generate.voices_trained'), source: 'trained' },
    { label: t('page_generate.voices_imported'), source: 'imported' },
  ]

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      aria-label={t('page_generate.choose_voice')}
      className="w-[300px] p-2"
      trigger={
        <button
          type="button"
          aria-label={t('page_generate.choose_voice')}
          className="flex h-11 max-w-[320px] min-w-0 items-center gap-2.5 rounded-pill border-0 bg-surface pr-3.5 pl-1.5 shadow-pill"
        >
          <Avatar id={voice?.id ?? DEFAULT_VOICE} name={name} />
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
      <Option
        id={DEFAULT_VOICE}
        name={t('page_generate.default_voice')}
        detail={t('page_generate.default_voice_detail')}
        selected={!voice}
        onSelect={() => select(DEFAULT_VOICE)}
      />
      {groups.map(({ label, source }) => {
        const items = voices.filter((item) => item.source === source)
        if (items.length === 0) return null
        return (
          <div key={source} role="group" aria-label={label}>
            <p className="m-0 px-2 pt-2.5 pb-1 text-xs font-bold text-fg-4">{label}</p>
            {items.map((item) => (
              <Option
                key={item.id}
                id={item.id}
                name={item.name}
                detail={voiceDetail(t, item)}
                problem={problem(item)}
                selected={item.id === voiceId}
                onSelect={() => select(item.id)}
              />
            ))}
          </div>
        )
      })}
    </Popover>
  )
}
