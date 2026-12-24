import { Dismiss16Regular } from '@fluentui/react-icons'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generationApi, referenceAudioPath, type Reference } from '@/api/generation'
import { apiErrorMessage } from '@/api/messages'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Segmented } from '@/components/ui/segmented'
import { TextAreaField, TextField } from '@/components/ui/text-field'
import { MiniWaveform } from '@/features/audio/MiniWaveform'
import { onFileDrop, pickFiles } from '@/platform/files'
import { Panel, PANEL_TITLE } from './Panel'
import { PlayButton } from './PlayButton'
import { REFERENCE_SECONDS, type SourceMode } from './settings'
import type { ModelSettings } from './queries'

const AUDIO_EXTENSIONS = ['wav', 'flac', 'mp3', 'ogg', 'aiff', 'aif']

/** Caption presets: the label is in the interface language, the caption in the model's. */
const PRESETS = [
  { label: 'page_generate.preset_low_male', caption: '低く落ち着いた男性の声' },
  { label: 'page_generate.preset_boy', caption: '少年のような明るい声' },
  { label: 'page_generate.preset_gentle_woman', caption: '優しいお姉さんの声' },
] as const

function ReferenceRow({ reference, onRemove }: { reference: Reference; onRemove: () => void }) {
  const { t } = useTranslation()
  const name = reference.name ?? reference.path
  return (
    <li className="flex min-w-0 items-center gap-2.5 rounded-card bg-field px-2 py-[7px] tight:py-1 tight:leading-tight">
      {reference.missing ? (
        <span className="size-[30px] shrink-0" />
      ) : (
        <PlayButton
          path={referenceAudioPath(reference)}
          label={t('page_generate.play_reference', { name })}
          className="size-[30px] bg-surface shadow-control"
        />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            'truncate font-display text-[12.5px] font-semibold',
            reference.missing && 'text-danger-text',
          )}
          title={name}
        >
          {name}
        </span>
        <span className="mt-[3px] flex h-3 items-center overflow-hidden">
          {reference.missing ? (
            <span className="text-[11px] font-medium text-danger-text">
              {t('page_generate.reference_missing')}
            </span>
          ) : (
            <MiniWaveform
              path={referenceAudioPath(reference)}
              width={128}
              height={12}
              color="--wave"
            />
          )}
        </span>
      </span>
      {!reference.missing && (
        <span className="shrink-0 font-display text-[11.5px] font-semibold text-muted">
          {reference.duration.toFixed(1)}s
        </span>
      )}
      <button
        type="button"
        aria-label={t('page_generate.remove_reference', { name })}
        title={t('page_generate.remove')}
        onClick={onRemove}
        className="flex size-[26px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent p-0 text-muted hover:text-fg"
      >
        <Dismiss16Regular aria-hidden className="size-3.5" />
      </button>
    </li>
  )
}

function ReferenceList({ loraModel }: { loraModel: ModelSettings }) {
  const { t } = useTranslation()
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const { settings, update, ready, mode, setMode } = loraModel
  const { references } = settings
  const total = references.reduce((sum, reference) => sum + reference.duration, 0)

  const add = useCallback(
    async (paths: string[]) => {
      setError(null)
      setAdding(true)
      try {
        // One at a time: those added before a bad file stay.
        for (const path of paths) {
          const added = await generationApi.addReference(path)
          update((current) => ({ references: [...current.references, added] }))
        }
      } catch (failure) {
        setError(apiErrorMessage(t, failure))
      } finally {
        setAdding(false)
      }
    },
    [t, update],
  )

  const choose = async () => {
    const paths = await pickFiles({
      multiple: true,
      filters: [{ name: t('page_generate.audio_files'), extensions: AUDIO_EXTENSIONS }],
    })
    if (paths) await add(paths)
  }

  useEffect(() => {
    if (!ready) return
    return onFileDrop((paths) => {
      // A dropped recording says which source is wanted.
      if (mode !== 'reference') setMode('reference')
      void add(paths)
    })
  }, [ready, mode, setMode, add])

  if (mode !== 'reference') return null
  return (
    <>
      {references.length > 0 && (
        <ul
          aria-label={t('page_generate.references')}
          className="m-0 flex min-h-10 list-none flex-col gap-2.5 overflow-y-auto p-0 tight:gap-1.5"
        >
          {references.map((reference, index) => (
            <ReferenceRow
              key={`${reference.path}-${index}`}
              reference={reference}
              onRemove={() =>
                update((current) => ({
                  references: current.references.filter((_, at) => at !== index),
                }))
              }
            />
          ))}
        </ul>
      )}
      <div
        title={t('page_generate.reference_limit', { seconds: REFERENCE_SECONDS })}
        className="shrink-0 rounded-card border-2 border-dashed border-border-dashed p-[9px] text-center text-xs font-medium text-muted tight:py-1"
      >
        {t('page_generate.drop_audio')}{' '}
        <button
          type="button"
          disabled={!ready || adding}
          onClick={() => void choose()}
          className="border-0 bg-transparent p-0 text-xs font-medium text-accent-text underline hover:text-accent-hover disabled:opacity-50"
        >
          {t('page_generate.choose_files')}
        </button>
        <span className="tight:hidden">
          {' · '}
          {t('page_generate.reference_limit', { seconds: REFERENCE_SECONDS })}
        </span>
      </div>
      {total > REFERENCE_SECONDS && (
        <p className="m-0 text-xs break-words text-sound-raw">
          {t('page_generate.reference_over', { seconds: REFERENCE_SECONDS })}
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 text-xs break-words text-danger-text">
          {error}
        </p>
      )}
    </>
  )
}

export function SourcePanel({ loraModel }: { loraModel: ModelSettings }) {
  const { t } = useTranslation()
  const { settings, mode, ready, update, setMode } = loraModel

  // Of the column's cards this one gives way first, by scrolling its list of references. The
  // floor leaves one row of the list; without it the card's content would be its minimum.
  const listed = mode === 'reference' && settings.references.length > 0

  return (
    <Panel
      aria-labelledby="generate-source"
      className={cn(
        'gap-2 tight:gap-1.5',
        listed ? 'min-h-[168px] shrink-[100] overflow-y-auto' : 'shrink-0',
      )}
    >
      <h2 id="generate-source" className={cn(PANEL_TITLE, 'tight:sr-only')}>
        {t('page_generate.source_title')}
      </h2>
      <Segmented<SourceMode>
        aria-label={t('page_generate.source_title')}
        value={mode}
        onValueChange={setMode}
        disabled={!ready}
        options={[
          { value: 'reference', label: t('page_generate.source_reference') },
          { value: 'caption', label: t('page_generate.source_caption') },
        ]}
        className="shrink-0 tight:[&_button]:h-6"
      />
      <ReferenceList loraModel={loraModel} />
      {mode === 'caption' && (
        <>
          <TextAreaField
            aria-label={t('page_generate.voice_caption')}
            placeholder={t('page_generate.voice_caption_hint')}
            value={settings.voice_caption}
            disabled={!ready}
            onChange={(event) => {
              const voice_caption = event.target.value
              update(() => ({ voice_caption }))
            }}
            inputClassName="h-[92px]"
          />
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map(({ label, caption }) => (
              <Button
                key={label}
                size="sm"
                disabled={!ready}
                title={caption}
                onClick={() => update(() => ({ voice_caption: caption }))}
              >
                {t(label)}
              </Button>
            ))}
          </div>
        </>
      )}
      <TextField
        label={
          <span className="whitespace-nowrap">
            {t('page_generate.style_caption')}{' '}
            <span className="text-xs font-medium text-muted">{t('page_generate.optional')}</span>
          </span>
        }
        placeholder={t('page_generate.style_caption_hint')}
        value={settings.style_caption}
        disabled={!ready}
        onChange={(event) => {
          const style_caption = event.target.value
          update(() => ({ style_caption }))
        }}
        className="mt-0.5 shrink-0 tight:mt-0 tight:flex-row tight:items-center tight:gap-2.5"
        inputClassName="tight:h-[30px]"
      />
    </Panel>
  )
}
