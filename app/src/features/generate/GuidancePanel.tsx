import { Collapsible } from '@base-ui/react/collapsible'
import { CaretDown12Filled } from '@fluentui/react-icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Segmented } from '@/components/ui/segmented'
import { SliderField } from '@/components/ui/slider-field'
import { Switch } from '@/components/ui/switch'
import { Panel, PANEL_TITLE } from './Panel'
import type { ModelSettings } from './queries'
import { GUIDANCE_DEFAULTS, SEED_LIMIT, speakerGuidance, type GuidanceKey } from './settings'

const SLIDER_END = 10

/** A number typed into a box; an empty box stands for `empty` when one is given. */
function NumberBox({
  label,
  value,
  min,
  max,
  integer = true,
  empty,
  placeholder,
  disabled,
  onChange,
  className,
}: {
  label: string
  value: number
  min: number
  max: number
  integer?: boolean
  empty?: number
  placeholder?: string
  disabled?: boolean
  onChange: (value: number) => void
  className?: string
}) {
  const [draft, setDraft] = useState<string | null>(null)

  const commit = () => {
    if (draft === null) return
    setDraft(null)
    const text = draft.trim()
    if (text === '') {
      if (empty !== undefined) onChange(empty)
      return
    }
    const typed = Number(text)
    if (!Number.isFinite(typed)) return
    const next = Math.min(max, Math.max(min, integer ? Math.round(typed) : typed))
    if (next !== value) onChange(next)
  }

  return (
    <label className={cn('flex min-w-0 flex-col', className)}>
      <span className="truncate text-[11px] font-medium text-muted">{label}</span>
      <input
        type="text"
        inputMode={integer ? 'numeric' : 'decimal'}
        value={draft ?? (value === empty ? '' : String(value))}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          else if (event.key === 'Escape') setDraft(null)
        }}
        className="w-full min-w-0 border-0 bg-transparent p-0 font-display text-[15px] font-extrabold text-fg placeholder:text-fg disabled:opacity-50"
      />
    </label>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="min-w-0 flex-1 truncate text-[12.5px] font-bold text-fg-2">{label}</span>
      {children}
    </div>
  )
}

function Dice({ turns }: { turns: number }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="size-[22px] text-pink transition-transform duration-500 ease-[cubic-bezier(.3,1.4,.5,1)]"
      style={{ transform: `rotate(${turns * 450}deg)` }}
    >
      <rect x="3" y="3" width="18" height="18" rx="5" fill="currentColor" />
      <circle cx="8.5" cy="8.5" r="1.7" className="fill-white" />
      <circle cx="12" cy="12" r="1.7" className="fill-white" />
      <circle cx="15.5" cy="15.5" r="1.7" className="fill-white" />
    </svg>
  )
}

export function GuidancePanel({ loraModel }: { loraModel: ModelSettings }) {
  const { t } = useTranslation()
  const { settings, mode, ready, update } = loraModel
  const [rolls, setRolls] = useState(0)
  const [more, setMore] = useState(false)
  const body = useRef<HTMLDivElement>(null)

  // In a low window the rows that were asked for open below the fold of the card.
  useEffect(() => {
    if (!more) return
    // After the panel has grown to its height.
    const timer = setTimeout(() => body.current?.scrollTo({ top: body.current.scrollHeight }), 220)
    return () => clearTimeout(timer)
  }, [more])

  const speaker = speakerGuidance(mode)

  const sliders: { key: GuidanceKey; label: string; hint: string }[] = [
    { key: 'cfg_text', label: t('page_generate.cfg_text'), hint: t('page_generate.cfg_text_hint') },
    {
      key: speaker,
      label: t(mode === 'reference' ? 'page_generate.cfg_speaker' : 'page_generate.cfg_voice'),
      hint: t(
        mode === 'reference' ? 'page_generate.cfg_speaker_hint' : 'page_generate.cfg_voice_hint',
      ),
    },
    {
      key: 'cfg_style',
      label: t('page_generate.cfg_style'),
      hint: t('page_generate.cfg_style_hint'),
    },
    { key: 'cfg_tag', label: t('page_generate.cfg_tag'), hint: t('page_generate.cfg_tag_hint') },
  ]

  return (
    <Collapsible.Root
      open={more}
      onOpenChange={setMore}
      render={<Panel aria-labelledby="generate-guidance" />}
      className="min-h-32 gap-2 tight:gap-1"
    >
      <div className="flex items-center gap-2">
        <h2 id="generate-guidance" className={cn(PANEL_TITLE, 'min-w-0 flex-1 truncate')}>
          {t('page_generate.guidance_title')}
        </h2>
        <Collapsible.Trigger render={<Button variant="ghost" size="xs" className="group" />}>
          {t('ui.more')}
          <CaretDown12Filled
            aria-hidden
            className="transition-transform duration-200 group-data-panel-open:rotate-180"
          />
        </Collapsible.Trigger>
        <Button size="xs" disabled={!ready} onClick={() => update(() => GUIDANCE_DEFAULTS)}>
          {t('page_generate.restore_defaults')}
        </Button>
      </div>
      <div
        ref={body}
        className="-mx-1 flex min-h-0 flex-col gap-2 overflow-y-auto px-1 tight:gap-1 [&>*]:shrink-0"
      >
        {sliders.map(({ key, label, hint }) => (
          <SliderField
            key={key}
            label={label}
            hint={hint}
            value={settings[key]}
            min={0}
            max={Math.max(SLIDER_END, settings[key])}
            step={0.1}
            disabled={!ready}
            onValueChange={(value) => update(() => ({ [key]: value }))}
            labelClassName="[&:lang(en)]:w-[84px]"
            className="[&_input]:h-7 [&_input]:font-display tight:[&_input]:h-[26px]"
          />
        ))}
        <div className="mt-0.5 flex gap-2 tight:mt-0">
          <NumberBox
            label={t('page_generate.steps')}
            value={settings.steps}
            min={1}
            max={200}
            disabled={!ready}
            onChange={(steps) => update(() => ({ steps }))}
            className="flex-[2] rounded-card bg-field px-3 py-[7px] tight:py-1 tight:leading-tight"
          />
          <div className="flex min-w-0 flex-[3] items-center gap-1.5 rounded-card bg-field py-[7px] pr-2 pl-3 tight:py-1 tight:leading-tight">
            <NumberBox
              label={t('page_generate.seed')}
              value={settings.seed}
              min={0}
              max={SEED_LIMIT}
              empty={-1}
              placeholder={t('page_generate.seed_random')}
              disabled={!ready}
              onChange={(seed) => update(() => ({ seed }))}
              className="flex-1"
            />
            <button
              type="button"
              aria-label={t('page_generate.new_seed')}
              title={t('page_generate.new_seed')}
              disabled={!ready}
              onClick={() => {
                setRolls((count) => count + 1)
                update(() => ({ seed: Math.floor(Math.random() * SEED_LIMIT) }))
              }}
              className="flex size-[34px] shrink-0 items-center justify-center rounded-control border-0 bg-surface p-0 shadow-control disabled:opacity-50 tight:size-[30px]"
            >
              <Dice turns={rolls} />
            </button>
          </div>
        </div>
        <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-starting-style:h-0 data-ending-style:h-0">
          <div className="flex flex-col gap-2.5 pb-px">
            <Row label={t('page_generate.duration')}>
              <input
                key={settings.seconds}
                type="text"
                inputMode="decimal"
                aria-label={t('page_generate.duration')}
                defaultValue={settings.seconds || ''}
                placeholder={t('page_generate.duration_auto')}
                disabled={!ready}
                onBlur={(event) => {
                  const typed = Number(event.target.value.trim())
                  const seconds = Number.isFinite(typed) ? Math.min(60, Math.max(0, typed)) : 0
                  event.target.value = seconds ? String(seconds) : ''
                  if (seconds !== settings.seconds) update(() => ({ seconds }))
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
                className="h-[30px] w-16 shrink-0 rounded-[8px] border-0 bg-field text-center text-[12.5px] font-bold text-fg placeholder:text-muted disabled:opacity-50"
              />
            </Row>
            <Row label={t('page_generate.candidates')}>
              <Segmented
                size="sm"
                aria-label={t('page_generate.candidates')}
                value={String(settings.num_candidates)}
                disabled={!ready}
                onValueChange={(value) => update(() => ({ num_candidates: Number(value) }))}
                options={['1', '2', '3', '4'].map((value) => ({ value, label: value }))}
                className="w-36 shrink-0"
              />
            </Row>
            <Row label={t('page_generate.trim_tail')}>
              <Switch
                aria-label={t('page_generate.trim_tail')}
                checked={settings.trim_tail}
                disabled={!ready}
                onCheckedChange={(trim_tail) => update(() => ({ trim_tail }))}
              />
            </Row>
          </div>
        </Collapsible.Panel>
      </div>
    </Collapsible.Root>
  )
}
