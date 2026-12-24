import { ArrowSync16Regular, MoreHorizontal20Regular } from '@fluentui/react-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isMessage, showApiError, translateMessage } from '@/api/messages'
import {
  deleteLoraModel,
  exportLoraModel,
  renameLoraModel,
  sampleLoraModel,
  loraModelKeys,
  loraModelPreviewPath,
  type LoraModel,
} from '@/api/loraModels'
import { useTaskEvents } from '@/api/taskEvents'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { confirm } from '@/components/ui/confirm'
import { Menu, MenuItem } from '@/components/ui/menu'
import { loraModelAvatar } from '@/features/avatars/avatar'
import { HeaderAvatar } from '@/features/avatars/HeaderAvatar'
import { useAvatarEditor } from '@/features/avatars/useAvatarEditor'
import { MiniWaveform } from '@/features/audio/MiniWaveform'
import { pickSaveFile } from '@/platform/files'
import { useBusy } from './data'
import { MoveToGroupDialog } from './groups'
import { loraModelStateText } from './ModelList'
import { NameDialog } from './NameDialog'
import { formatLearningRate } from './state'
import { PlayButton, SectionLabel, WELL } from './ui'
import { usePlayer } from './usePlayer'

/** An imported model or a checkpoint saved apart: its sample, what it is, and what to do with it. */
export function ImportedModel({
  loraModel,
  narrowMenu,
}: {
  loraModel: LoraModel
  narrowMenu?: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [sampling, setSampling] = useState<string | null>(null)
  // A sample is compute work: it waits for the task under way, a download does not count.
  const busy = useBusy()
  const avatar = useAvatarEditor({ kind: 'lora_model', id: loraModel.id })
  const [version, setVersion] = useState(0)
  const [renaming, setRenaming] = useState(false)
  const [moving, setMoving] = useState(false)
  const path = loraModel.preview ? `${loraModelPreviewPath(loraModel.id)}?v=${version}` : null
  // The waveform fills its row, as wide as the window makes it.
  const box = useRef<HTMLSpanElement>(null)
  const [waveWidth, setWaveWidth] = useState(420)
  useEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(() =>
      setWaveWidth(Math.max(40, Math.floor(element.clientWidth))),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const player = usePlayer(path)

  useTaskEvents(
    (event) => {
      if (event.task_id !== sampling) return
      if (event.event === 'result' || event.event === 'error' || event.event === 'cancelled') {
        setSampling(null)
        setVersion((value) => value + 1)
        void client.invalidateQueries({ queryKey: loraModelKeys.all })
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
      setSampling((await sampleLoraModel(loraModel.id)).task_id)
    } catch (error) {
      showApiError(t, t('page_models.sample_failed'), error)
    }
  }

  const exportPack = async () => {
    const destination = await pickSaveFile({
      defaultPath: `${loraModel.name}-LoRA.zip`,
      filters: [{ name: t('page_models.model_package'), extensions: ['zip'] }],
    })
    if (!destination) return
    try {
      await exportLoraModel(loraModel.id, destination)
    } catch (error) {
      showApiError(t, t('page_models.export_failed'), error)
    }
  }

  const rename = async (name: string) => {
    try {
      await renameLoraModel(loraModel.id, name)
      await client.invalidateQueries({ queryKey: loraModelKeys.all })
      return true
    } catch (error) {
      showApiError(t, t('page_models.rename_failed'), error)
      return false
    }
  }

  const remove = async () => {
    const ok = await confirm({
      title: t('page_models.delete_model_title', { name: loraModel.name }),
      description: t('page_models.delete_model_description'),
      confirmLabel: t('page_models.delete_files'),
      danger: true,
    })
    if (!ok) return
    try {
      await deleteLoraModel(loraModel.id)
      await client.invalidateQueries({ queryKey: loraModelKeys.all })
      void navigate({ to: '/models', search: {} })
    } catch (error) {
      showApiError(t, t('page_models.delete_failed'), error)
    }
  }

  const problem =
    loraModel.base_problem && isMessage(loraModel.base_problem)
      ? translateMessage(t, loraModel.base_problem)
      : null
  const parameters = Object.entries(loraModel.parameters ?? {})
  const details: [string, string][] = [
    [t('page_models.detail_source'), loraModelStateText(t, loraModel)],
    [
      t('page_models.detail_steps'),
      loraModel.step ? t('page_models.steps_value', { step: loraModel.step }) : '–',
    ],
    [t('page_models.setting_base'), loraModel.base_name ?? loraModel.base_id ?? '–'],
    [
      t('page_models.detail_created'),
      loraModel.created ? new Date(loraModel.created).toLocaleString(i18n.language) : '–',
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
        <span className="flex min-w-0 items-center gap-1">
          <HeaderAvatar
            source={loraModelAvatar(loraModel)}
            muted
            onChange={() => void avatar.change()}
          />
          <h2
            className="m-0 ml-2 min-w-0 truncate font-display text-[23px] font-extrabold"
            title={loraModel.name}
          >
            {loraModel.name}
          </h2>
          <Menu
            trigger={
              <button
                type="button"
                aria-label={t('page_models.model_actions')}
                className="flex size-[30px] shrink-0 items-center justify-center rounded-control-sm border-0 bg-transparent p-0 text-muted hover:bg-fill hover:text-fg"
              >
                <MoreHorizontal20Regular aria-hidden />
              </button>
            }
          >
            <MenuItem onClick={() => setRenaming(true)}>{t('page_models.rename')}</MenuItem>
            <MenuItem onClick={() => setMoving(true)}>{t('page_models.group_move')}</MenuItem>
            <MenuItem onClick={() => void avatar.change()}>
              {t('page_models.avatar_change')}
            </MenuItem>
            {loraModel.avatar && (
              <MenuItem onClick={() => void avatar.reset()}>
                {t('page_models.avatar_reset')}
              </MenuItem>
            )}
          </Menu>
        </span>
        {avatar.dialog}
        {renaming && (
          <NameDialog
            title={t('page_models.rename')}
            label={t('page_models.model_name')}
            initial={loraModel.name}
            onSave={rename}
            onClose={() => setRenaming(false)}
          />
        )}
        {moving && (
          <MoveToGroupDialog
            id={loraModel.id}
            name={loraModel.name}
            onClose={() => setMoving(false)}
          />
        )}
        <span className="flex-1" />
        <span className="text-xs font-semibold text-muted">{loraModelStateText(t, loraModel)}</span>
      </header>
      <div className="flex min-h-0 flex-1 gap-[18px]">
        <section
          aria-label={t('page_models.sample')}
          className="flex min-w-0 flex-1 flex-col gap-3.5 overflow-hidden pt-2 pl-1"
        >
          <div className="flex items-center gap-2.5">
            <SectionLabel>{t('page_models.sample')}</SectionLabel>
            <Button size="sm" disabled={!!sampling || busy} onClick={() => void regenerate()}>
              <ArrowSync16Regular aria-hidden />
              {sampling
                ? t('page_models.sampling')
                : t(path ? 'page_models.regenerate' : 'page_models.make_sample')}
            </Button>
            {busy && !sampling && (
              <span className="min-w-0 text-xs text-muted">
                {t('page_models.sample_wait_for_task')}
              </span>
            )}
          </div>
          {loraModel.preview_text && (
            <div
              lang="ja"
              className="rounded-[12px] bg-fill px-3 py-2 font-ja text-sm font-medium text-fg-2"
            >
              {loraModel.preview_text}
            </div>
          )}
          <div
            className={cn(
              'flex shrink-0 items-center gap-3 rounded-[14px] px-2.5 py-2',
              path ? 'bg-tone-soft shadow-[inset_0_0_0_2px_var(--pink)]' : 'bg-fill',
            )}
          >
            <PlayButton
              playing={player.playing}
              disabled={!path}
              onClick={() => void player.toggle()}
              label={t('ui.play')}
              className="bg-pink"
            />
            <span ref={box} className="flex h-[26px] min-w-0 flex-1 items-center overflow-hidden">
              {path ? (
                <MiniWaveform
                  path={path}
                  width={waveWidth}
                  height={26}
                  color="--pink"
                  progress={player.progress}
                  onSeek={player.seek}
                />
              ) : (
                <span className="text-xs text-muted">{t('page_models.no_sample')}</span>
              )}
            </span>
          </div>
          {problem && (
            <p className="m-0 text-xs font-bold break-words text-danger-text">{problem}</p>
          )}
          <span className="flex-1" />
          <div className="flex shrink-0 flex-wrap items-center gap-2 pt-1">
            <Button
              variant="danger"
              size="pill"
              className="bg-transparent px-1"
              onClick={() => void remove()}
            >
              {t('page_models.delete_files')}
            </Button>
            <span className="flex-1" />
            <Button size="pill" onClick={() => void exportPack()}>
              {t('page_models.export_pack')}
            </Button>
            <Button
              variant="primary"
              size="pill"
              disabled={!loraModel.base_id}
              onClick={() =>
                void navigate({ to: '/generate', search: { loraModel: loraModel.id } })
              }
            >
              {t('page_models.use_for_generation')}
            </Button>
          </div>
        </section>
        <section
          aria-label={t('page_models.details')}
          className={cn(
            WELL,
            'flex w-[320px] shrink-0 flex-col gap-2.5 overflow-hidden px-[18px] py-4 max-[1180px]:w-[280px]',
          )}
        >
          <SectionLabel className="flex-none">{t('page_models.details')}</SectionLabel>
          <dl className="m-0 flex min-h-0 flex-1 flex-col overflow-y-auto">
            {details.map(([key, value]) => (
              <div key={key} className="flex shrink-0 items-baseline gap-3 py-[5px]">
                <dt className="shrink-0 text-[12.5px] whitespace-nowrap text-muted">{key}</dt>
                {/* A value too long for the column wraps rather than hiding its end. */}
                <dd className="m-0 ml-auto min-w-0 text-right text-[13px] font-bold break-words">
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
