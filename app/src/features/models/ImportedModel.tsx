import { ArrowSync16Regular } from '@fluentui/react-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isMessage, showApiError, translateMessage } from '@/api/messages'
import {
  deleteVoice,
  exportVoice,
  sampleVoice,
  voiceKeys,
  voicePreviewPath,
  type Voice,
} from '@/api/models'
import { useTaskEvents } from '@/api/taskEvents'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { confirm } from '@/components/ui/confirm'
import { MiniWaveform } from '@/features/audio/MiniWaveform'
import { pickSaveFile } from '@/platform/files'
import { voiceStateText } from './ModelList'
import { formatLearningRate } from './state'
import { PANEL, PlayButton, SectionLabel } from './ui'
import { usePlayer } from './usePlayer'

/** An imported model or a checkpoint saved apart: its sample, what it is, and what to do with it. */
export function ImportedModel({ voice, narrowMenu }: { voice: Voice; narrowMenu?: ReactNode }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [sampling, setSampling] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const path = voice.preview ? `${voicePreviewPath(voice.id)}?v=${version}` : null
  const player = usePlayer(path)

  useTaskEvents(
    (event) => {
      if (event.task_id !== sampling) return
      if (event.event === 'result' || event.event === 'error' || event.event === 'cancelled') {
        setSampling(null)
        setVersion((value) => value + 1)
        void client.invalidateQueries({ queryKey: voiceKeys.all })
        if (event.event === 'error' && isMessage(event.message)) {
          showApiError(
            t,
            t('page_models.sample_failed'),
            new Error(translateMessage(t, event.message)),
          )
        }
      }
    },
    [sampling],
  )

  const regenerate = async () => {
    try {
      setSampling((await sampleVoice(voice.id)).task_id)
    } catch (error) {
      showApiError(t, t('page_models.sample_failed'), error)
    }
  }

  const exportPack = async () => {
    const destination = await pickSaveFile({
      defaultPath: `${voice.name}.irovoice`,
      filters: [{ name: 'Irodori', extensions: ['irovoice'] }],
    })
    if (!destination) return
    try {
      await exportVoice(voice.id, destination)
    } catch (error) {
      showApiError(t, t('page_models.export_failed'), error)
    }
  }

  const remove = async () => {
    const ok = await confirm({
      title: t('page_models.delete_model_title', { name: voice.name }),
      description: t('page_models.delete_model_description'),
      confirmLabel: t('page_models.delete_files'),
      danger: true,
    })
    if (!ok) return
    try {
      await deleteVoice(voice.id)
      await client.invalidateQueries({ queryKey: voiceKeys.all })
      void navigate({ to: '/models', search: {} })
    } catch (error) {
      showApiError(t, t('page_models.delete_failed'), error)
    }
  }

  const problem =
    voice.base_problem && isMessage(voice.base_problem)
      ? translateMessage(t, voice.base_problem)
      : null
  const parameters = Object.entries(voice.parameters ?? {})
  const details: [string, string][] = [
    [t('page_models.detail_source'), voiceStateText(t, voice)],
    [
      t('page_models.detail_steps'),
      voice.step ? t('page_models.steps_value', { step: voice.step }) : '–',
    ],
    [t('page_models.setting_base'), voice.base_name ?? voice.base_id ?? '–'],
    [
      t('page_models.detail_created'),
      voice.created ? new Date(voice.created).toLocaleString(i18n.language) : '–',
    ],
    ...parameters.map(([key, value]): [string, string] => [
      key,
      key === 'learning_rate' && typeof value === 'number'
        ? formatLearningRate(value)
        : String(value),
    ]),
  ]

  return (
    <>
      <header className="flex min-h-11 flex-wrap items-center gap-4">
        {narrowMenu}
        <h2 className="m-0 min-w-0 truncate text-[22px] font-black" title={voice.name}>
          {voice.name}
        </h2>
        <span className="flex-1" />
        <span className="text-xs font-semibold text-muted">{voiceStateText(t, voice)}</span>
      </header>
      <div className="flex min-h-0 flex-1 gap-3.5">
        <section
          aria-label={t('page_models.sample')}
          className={cn(PANEL, 'flex min-w-0 flex-1 flex-col gap-3.5 overflow-hidden p-[18px]')}
        >
          <div className="flex items-center gap-2.5">
            <SectionLabel>{t('page_models.sample')}</SectionLabel>
            <Button size="sm" disabled={!!sampling} onClick={() => void regenerate()}>
              <ArrowSync16Regular aria-hidden />
              {sampling ? t('page_models.sampling') : t('page_models.regenerate')}
            </Button>
          </div>
          {voice.preview_text && (
            <div
              lang="ja"
              className="rounded-[8px] bg-fill px-3 py-2 font-ja text-sm font-medium text-fg-2"
            >
              {voice.preview_text}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-3 rounded-[11px] bg-tone-soft px-2.5 py-2 shadow-[inset_0_0_0_2px_var(--pink)]">
            <PlayButton
              playing={player.playing}
              disabled={!path}
              onClick={() => void player.toggle()}
              label={t('ui.play')}
              className="bg-pink"
            />
            <span className="flex h-[26px] min-w-0 flex-1 items-center overflow-hidden">
              {path ? (
                <MiniWaveform path={path} width={420} height={26} color="--pink" />
              ) : (
                <span className="text-xs text-muted">{t('page_models.no_sample')}</span>
              )}
            </span>
          </div>
          {problem && (
            <p className="m-0 text-xs font-bold break-words text-danger-text">{problem}</p>
          )}
          <span className="flex-1" />
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-fill-strong pt-3.5">
            <Button
              variant="danger"
              size="pill"
              className="bg-transparent px-1"
              onClick={() => void remove()}
            >
              {t('page_models.delete_files_ellipsis')}
            </Button>
            <span className="flex-1" />
            <Button size="pill" onClick={() => void exportPack()}>
              {t('page_models.export_pack')}
            </Button>
            <Button
              variant="primary"
              size="pill"
              disabled={!voice.base_id}
              onClick={() => void navigate({ to: '/generate', search: { voice: voice.id } })}
            >
              {t('page_models.use_for_generation')}
            </Button>
          </div>
        </section>
        <section
          aria-label={t('page_models.details')}
          className={cn(
            PANEL,
            'flex w-[320px] shrink-0 flex-col gap-2.5 overflow-hidden p-[18px] max-[1180px]:w-[280px]',
          )}
        >
          <SectionLabel className="flex-none">{t('page_models.details')}</SectionLabel>
          <dl className="m-0 flex min-h-0 flex-1 flex-col overflow-y-auto">
            {details.map(([key, value]) => (
              <div
                key={key}
                className="flex shrink-0 items-center gap-2 border-b border-dashed border-border py-[5px]"
              >
                <dt className="min-w-0 flex-1 truncate text-[12.5px] text-muted">{key}</dt>
                <dd className="m-0 max-w-[60%] truncate text-[13px] font-bold" title={value}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </>
  )
}
