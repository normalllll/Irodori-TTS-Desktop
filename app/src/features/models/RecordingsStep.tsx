import {
  Add16Regular,
  ChevronDown16Regular,
  ChevronLeft16Regular,
  ChevronRight16Regular,
  Delete16Regular,
  Dismiss12Regular,
  Play16Filled,
  Pause16Filled,
  Search16Regular,
} from '@fluentui/react-icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { showApiError, translateMessage, isMessage } from '@/api/messages'
import {
  editRecording,
  importRecordings,
  materialAudioPath,
  peaksSignature,
  projectKeys,
  projectPeaksQuery,
  removeRecordings,
  setVoiceCaptions,
  transcribe,
  transcriptTemplate,
  type Material,
  type Project,
} from '@/api/projects'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/components/ui/cn'
import { confirm } from '@/components/ui/confirm'
import { EmptyState } from '@/components/ui/empty-state'
import { Menu, MenuCheckboxItem, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { Switch } from '@/components/ui/switch'
import { showError } from '@/components/ui/toasts'
import { MiniWaveform } from '@/features/audio/MiniWaveform'
import { CompactTagEditor } from '@/features/tag-editor/CompactTagEditor'
import { stripTags } from '@/features/tag-editor/tags'
import { onFileDrop, pickFiles, pickFolder } from '@/platform/files'
import { useSettingsStore } from '@/stores/settings'
import { useBusy, useProjectTask } from './data'
import {
  cleanCaptions,
  draftOf,
  filterRecordings,
  needsAttention,
  planDrop,
  recordingStatus,
  RECORDING_TONE,
  sameDraft,
  type RecordingDraft,
  type RecordingStatus,
} from './state'
import { IconButton, PlayButton, SectionLabel, ToneText, WELL } from './ui'
import { useRowWindow } from './rowWindow'
import { usePlayer } from './usePlayer'

export function recordingStatusText(t: (key: string) => string, status: RecordingStatus): string {
  return t(`page_models.recording_${status}`)
}

export interface RecordingsStepProps {
  project: Project
  busy: boolean
  /** A recording to open, such as one preprocessing failed on. */
  focus?: string | null
}

/** The height of a recording's row; the list places each row by it. */
const ROW_HEIGHT = 46

export function RecordingsStep({ project, busy, focus }: RecordingsStepProps) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [query, setQuery] = useState('')
  const [attentionWanted, setAttentionWanted] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(focus ?? null)
  // A transcription starts only while the backend runs nothing else.
  const waiting = useBusy()
  const split = useSettingsStore((state) => state.splitLongRecordings)
  const setSplit = useSettingsStore((state) => state.setSplitLongRecordings)
  const importing = useProjectTask(project.root)?.kind === 'transcribe'
  const attention = project.materials.filter(needsAttention).length
  // With nothing left to review the filter is off and cannot be turned on.
  const attentionOnly = attentionWanted && attention > 0
  const rows = useMemo(
    () => filterRecordings(project.materials, query, attentionOnly),
    [project.materials, query, attentionOnly],
  )
  const signature = useMemo(() => peaksSignature(project.materials), [project.materials])
  const { attach: attachRows, first, end } = useRowWindow(rows.length, ROW_HEIGHT)
  // The row that plays stays rendered when it scrolls away, so its sound goes on.
  const [playingId, setPlayingId] = useState<string | null>(null)
  const reportPlaying = useCallback(
    (id: string, playing: boolean) =>
      setPlayingId((current) => (playing ? id : current === id ? null : current)),
    [],
  )
  const playingIndex = playingId ? rows.findIndex((item) => item.id === playingId) : -1
  const rendered: number[] = []
  for (let index = first; index < end; index += 1) rendered.push(index)
  if (playingIndex >= 0 && (playingIndex < first || playingIndex >= end)) {
    rendered.push(playingIndex)
  }
  const { data: peaks } = useQuery(projectPeaksQuery(project.id, signature))
  const selected =
    project.materials.find((item) => item.id === selectedId) ?? rows[0] ?? project.materials[0]

  // A recording opened from elsewhere is shown whatever the filter holds.
  const [opened, setOpened] = useState(focus)
  if (focus !== opened) {
    setOpened(focus)
    if (focus) {
      setSelectedId(focus)
      setQuery('')
      setAttentionWanted(false)
    }
  }

  const refresh = () => client.invalidateQueries({ queryKey: projectKeys.all })

  const patchCache = (item: Material) => {
    client.setQueryData(
      projectKeys.detail(project.id),
      (old: Project | undefined) =>
        old && {
          ...old,
          materials: old.materials.map((entry) => (entry.id === item.id ? item : entry)),
        },
    )
  }

  const setIncluded = async (item: Material, included: boolean) => {
    try {
      patchCache(await editRecording(project.id, item.id, { included, reviewed: false }))
      void refresh()
    } catch (error) {
      showApiError(t, t('page_models.save_failed'), error)
    }
  }

  const importFolder = async (folder: string, csv?: string | null, withTranscripts = true) => {
    try {
      if (withTranscripts) {
        // Long recordings are cut after the import; their text is divided among the clips.
        const result = await importRecordings(project.id, folder, csv, split)
        if (result.imported.length === 0) showError(t('page_models.import_nothing'))
      } else {
        await transcribe(project.id, { folder, split })
      }
      void refresh()
    } catch (error) {
      showApiError(t, t('page_models.import_failed'), error)
    }
  }

  const importAndTranscribe = async () => {
    const folder = await pickFolder()
    if (folder) await importFolder(folder, null, false)
  }

  const importWithCsv = async () => {
    const folder = await pickFolder()
    if (!folder) return
    const csv = await pickFiles({ filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (csv?.[0]) await importFolder(folder, csv[0])
  }

  const importWithText = async () => {
    const folder = await pickFolder()
    if (folder) await importFolder(folder)
  }

  // Dropped folders are transcribed like the import button's; a CSV beside them names the text.
  const drop = (paths: string[]) => {
    const plan = planDrop(paths, { busy, waiting })
    if (plan.kind === 'not_a_folder') showError(t('page_models.drop_folder'))
    if (plan.kind !== 'import') return
    for (const folder of plan.folders) void importFolder(folder, plan.csv, !!plan.csv)
  }
  const dropRef = useRef(drop)
  useEffect(() => {
    dropRef.current = drop
  })
  useEffect(() => onFileDrop((paths) => dropRef.current(paths)), [])

  const downloadTemplate = async () => {
    try {
      const blob = await transcriptTemplate()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = 'transcripts.csv'
      link.click()
      URL.revokeObjectURL(link.href)
    } catch (error) {
      showApiError(t, t('page_models.template_failed'), error)
    }
  }

  const retranscribe = async (ids: string[]) => {
    if (!ids.length) return
    try {
      await transcribe(project.id, { materials: ids })
    } catch (error) {
      showApiError(t, t('page_models.transcribe_failed'), error)
    }
  }

  const clearAll = async () => {
    const ok = await confirm({
      title: t('page_models.clear_title'),
      description: t('page_models.clear_description', { count: project.materials.length }),
      confirmLabel: t('page_models.clear_confirm'),
      danger: true,
    })
    if (!ok) return
    try {
      await removeRecordings(
        project.id,
        project.materials.map((item) => item.id),
      )
      void refresh()
    } catch (error) {
      showApiError(t, t('page_models.remove_failed'), error)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 gap-[18px]">
      <section
        aria-label={t('page_models.recordings_label')}
        className="@container flex min-w-0 flex-1 flex-col overflow-hidden"
      >
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <Button
            variant="primary"
            size="pill"
            disabled={busy || waiting}
            onClick={() => void importAndTranscribe()}
          >
            <Add16Regular aria-hidden />
            {t('page_models.import_recordings')}
          </Button>
          <Menu
            trigger={
              <Button size="pill" disabled={busy}>
                {t('ui.more')}
                <ChevronDown16Regular aria-hidden />
              </Button>
            }
          >
            <MenuItem onClick={() => void importWithCsv()}>{t('page_models.import_csv')}</MenuItem>
            <MenuItem onClick={() => void importWithText()}>
              {t('page_models.import_text')}
            </MenuItem>
            <MenuItem onClick={() => void downloadTemplate()}>
              {t('page_models.csv_template')}
            </MenuItem>
            <MenuSeparator />
            <MenuCheckboxItem checked={split} onCheckedChange={setSplit}>
              {t('asr.split')}
            </MenuCheckboxItem>
            <MenuSeparator />
            <MenuItem
              disabled={rows.length === 0 || waiting}
              onClick={() => void retranscribe(rows.map((item) => item.id))}
            >
              {t('page_models.retranscribe_listed', { count: rows.length })}
            </MenuItem>
            <MenuItem
              danger
              disabled={project.materials.length === 0}
              onClick={() => void clearAll()}
            >
              {t('page_models.clear_recordings')}
            </MenuItem>
          </Menu>
          <button
            type="button"
            aria-pressed={attentionOnly}
            disabled={attention === 0}
            onClick={() => setAttentionWanted(!attentionOnly)}
            className={cn(
              'inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-pill border-0 px-3.5 text-[13px] font-bold whitespace-nowrap',
              attention === 0
                ? 'bg-fill text-muted'
                : attentionOnly
                  ? 'bg-sound-dot text-white'
                  : 'bg-sound-soft text-sound-fg',
            )}
          >
            {attention > 0 && (
              <span
                className={cn(
                  'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-pill px-1 font-display text-[10.5px] font-extrabold tabular-nums',
                  attentionOnly ? 'bg-white/30 text-white' : 'bg-sound-dot text-white',
                )}
              >
                {attention}
              </span>
            )}
            {t('page_models.needs_review_filter')}
          </button>
          <span className="flex-1" />
          <label className="flex h-[34px] w-[min(210px,30%)] min-w-[120px] shrink-0 items-center gap-1.5 rounded-pill bg-fill px-3.5 text-muted">
            <Search16Regular aria-hidden className="shrink-0" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('page_models.filter')}
              aria-label={t('page_models.filter')}
              className="w-full min-w-0 border-0 bg-transparent text-[13px] font-medium text-fg outline-none placeholder:text-faint"
            />
          </label>
        </div>
        {waiting && (
          <p className="m-0 -mt-1.5 px-3.5 pb-1.5 text-xs text-muted">
            {t('page_models.wait_for_task')}
          </p>
        )}

        {project.materials.length === 0 && importing ? (
          <EmptyState
            className="flex-1"
            title={t('page_models.importing_recordings')}
            description={t('page_models.importing_recordings_hint')}
          />
        ) : project.materials.length === 0 ? (
          <EmptyState
            className="flex-1"
            title={t('page_models.no_recordings')}
            description={t('page_models.no_recordings_hint')}
            action={
              <div className="flex flex-col items-center gap-3">
                <Button
                  size="pill"
                  disabled={busy || waiting}
                  onClick={() => void importAndTranscribe()}
                >
                  {t('page_models.import_recordings')}
                </Button>
                <Switch
                  checked={split}
                  onCheckedChange={setSplit}
                  label={t('asr.split')}
                  className="font-medium text-fg-3"
                />
              </div>
            }
          />
        ) : (
          <>
            <div
              role="row"
              className="flex h-[30px] shrink-0 items-center gap-3.5 px-3.5 text-[11.5px] font-bold text-muted"
            >
              <span className="w-[17px] shrink-0" title={t('page_models.included')}>
                <span className="sr-only">{t('page_models.column_train')}</span>
              </span>
              <span className="w-7 shrink-0" />
              <span className="min-w-0 flex-1">{t('page_models.column_text')}</span>
              <span className="w-[88px] shrink-0 @max-[520px]:hidden">
                {t('page_models.column_wave')}
              </span>
              <span className="w-[52px] shrink-0">{t('page_models.column_duration')}</span>
              <span className="w-[100px] shrink-0">{t('page_models.column_status')}</span>
            </div>
            <div ref={attachRows} className="min-h-0 flex-1 overflow-y-auto">
              {rows.length === 0 && (
                <p className="m-0 p-4 text-center text-xs text-muted">
                  {t('page_models.nothing_matches')}
                </p>
              )}
              {/* Only the rows near the scroll position are rendered, each at its own place. */}
              <div
                role="list"
                aria-label={t('page_models.recordings_label')}
                className="relative"
                style={{ height: rows.length * ROW_HEIGHT }}
              >
                {rendered.map((index) => {
                  const item = rows[index]!
                  return (
                    <RecordingRow
                      key={item.id}
                      style={{ top: index * ROW_HEIGHT }}
                      position={index + 1}
                      total={rows.length}
                      onPlaying={reportPlaying}
                      projectId={project.id}
                      item={item}
                      peaks={peaks?.get(item.id) ?? null}
                      active={item.id === selected?.id}
                      busy={busy}
                      onSelect={() => setSelectedId(item.id)}
                      onInclude={(included) => void setIncluded(item, included)}
                    />
                  )
                })}
              </div>
            </div>
          </>
        )}
      </section>

      {selected ? (
        <RecordingDetail
          key={selected.id}
          project={project}
          item={selected}
          peaks={peaks?.get(selected.id) ?? null}
          busy={busy}
          position={project.materials.indexOf(selected)}
          onMove={(offset) => {
            const list = rows.length ? rows : project.materials
            const index = list.findIndex((entry) => entry.id === selected.id)
            const next = list[index + offset]
            if (next) setSelectedId(next.id)
          }}
          onSaved={(item) => {
            patchCache(item)
            void refresh()
          }}
          // Transcribing needs the GPU, so any running task makes it wait.
          onRetranscribe={waiting ? undefined : () => void retranscribe([selected.id])}
          onRemoved={() => {
            setSelectedId(null)
            void refresh()
          }}
        />
      ) : (
        <section
          className={cn(
            WELL,
            'flex w-[clamp(300px,34.6%,400px)] shrink-0 items-center justify-center p-[18px]',
          )}
        >
          <p className="m-0 text-center text-xs text-muted">{t('page_models.select_recording')}</p>
        </section>
      )}
    </div>
  )
}

function RecordingRow({
  style,
  position,
  total,
  onPlaying,
  projectId,
  item,
  peaks,
  active,
  busy,
  onSelect,
  onInclude,
}: {
  style: CSSProperties
  position: number
  total: number
  onPlaying: (id: string, playing: boolean) => void
  projectId: string
  item: Material
  peaks: Float32Array | null
  active: boolean
  busy: boolean
  onSelect: () => void
  onInclude: (included: boolean) => void
}) {
  const { t } = useTranslation()
  const path = materialAudioPath(projectId, item.id)
  const { playing, toggle } = usePlayer(path)
  const status = recordingStatus(item)
  useEffect(() => {
    onPlaying(item.id, playing)
    return () => onPlaying(item.id, false)
  }, [onPlaying, item.id, playing])
  return (
    <div
      role="listitem"
      aria-posinset={position}
      aria-setsize={total}
      style={style}
      className={cn(
        'absolute inset-x-0 flex h-11 items-center gap-3.5 rounded-[12px] px-3.5',
        active ? 'bg-accent-soft' : 'hover:bg-row-active',
      )}
    >
      <span className="flex w-[17px] shrink-0 justify-center">
        <Checkbox
          aria-label={t('page_models.include_named', { name: item.file_name })}
          checked={item.included}
          disabled={busy}
          onCheckedChange={(checked) => onInclude(checked)}
        />
      </span>
      <button
        type="button"
        aria-label={t('page_models.play_named', { name: item.file_name })}
        aria-pressed={playing}
        onClick={() => void toggle()}
        className="flex size-7 shrink-0 items-center justify-center rounded-[9px] border-0 bg-fill-strong p-0 text-fg"
      >
        {playing ? <Pause16Filled aria-hidden /> : <Play16Filled aria-hidden className="size-3" />}
      </button>
      <button
        type="button"
        aria-current={active ? 'true' : undefined}
        aria-label={stripTags(item.text) || item.file_name}
        onClick={onSelect}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3.5 border-0 bg-transparent p-0 text-left text-fg"
      >
        <span
          lang="ja"
          title={item.text}
          className={cn(
            'min-w-0 flex-1 truncate font-ja text-sm font-medium',
            !item.included && 'text-muted',
            !item.text && 'text-faint italic',
          )}
        >
          {stripTags(item.text) ||
            t(item.transcribing ? 'page_models.transcribing_text' : 'page_models.no_text')}
        </span>
        <span className="flex w-[88px] shrink-0 items-center @max-[520px]:hidden">
          <MiniWaveform
            path={path}
            peaks={peaks}
            color={active ? '--accent-deep' : '--track-strong'}
          />
        </span>
        <span className="w-[52px] shrink-0 font-display text-[12.5px] font-semibold text-fg-2 tabular-nums">
          {item.duration != null
            ? t('page_models.seconds', { value: item.duration.toFixed(1) })
            : '–'}
        </span>
        <span className="w-[100px] shrink-0 text-xs font-bold">
          <ToneText tone={RECORDING_TONE[status]}>{recordingStatusText(t, status)}</ToneText>
        </span>
      </button>
    </div>
  )
}

function RecordingDetail({
  project,
  item,
  peaks,
  busy,
  position,
  onMove,
  onSaved,
  onRetranscribe,
  onRemoved,
}: {
  project: Project
  item: Material
  peaks: Float32Array | null
  busy: boolean
  position: number
  onMove: (offset: number) => void
  onSaved: (item: Material) => void
  /** Absent while another task runs. */
  onRetranscribe?: () => void
  onRemoved: () => void
}) {
  const { t } = useTranslation()
  const path = materialAudioPath(project.id, item.id)
  const player = usePlayer(path)
  const [draft, setDraft] = useState<RecordingDraft>(() => draftOf(item))
  const [blocked, setBlocked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)
  const saved = draftOf(item)
  const dirty = !sameDraft(draft, saved)
  const status = recordingStatus(item)
  const asr = item.asr as { check_text?: string | null; needs_review?: boolean } | undefined

  // A change made elsewhere (the include box in the table) arrives when nothing is edited here.
  const [copy, setCopy] = useState(item)
  if (copy !== item) {
    setCopy(item)
    if (sameDraft(draft, draftOf(copy))) setDraft(draftOf(item))
  }

  const save = async () => {
    if (saving || blocked || busy) return
    setSaving(true)
    try {
      const result = await editRecording(project.id, item.id, {
        text: draft.text,
        style_captions: cleanCaptions(draft.style_captions),
        included: draft.included,
        reviewed: true,
      })
      onSaved(result)
      setDraft(draftOf(result))
    } catch (error) {
      showApiError(t, t('page_models.save_failed'), error)
    } finally {
      setSaving(false)
    }
  }

  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const remove = async () => {
    const ok = await confirm({
      title: t('page_models.remove_title'),
      description: t('page_models.remove_description', { name: item.file_name }),
      confirmLabel: t('page_models.remove_confirm'),
      danger: true,
    })
    if (!ok) return
    try {
      await removeRecordings(project.id, [item.id])
      onRemoved()
    } catch (error) {
      showApiError(t, t('page_models.remove_failed'), error)
    }
  }

  const addCaption = () => {
    const text = adding?.trim()
    if (text)
      setDraft((value) => ({
        ...value,
        style_captions: cleanCaptions([...value.style_captions, text]),
      }))
    setAdding(null)
  }

  const errorText = item.error && isMessage(item.error) ? translateMessage(t, item.error) : null

  return (
    <section
      aria-label={t('page_models.detail_label')}
      className={cn(
        WELL,
        'flex w-[clamp(300px,34.6%,400px)] shrink-0 flex-col gap-3 overflow-hidden px-[18px] py-4',
      )}
    >
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 truncate font-display text-sm font-bold" title={item.file_name}>
          {item.file_name}
        </span>
        <span className="mr-auto shrink-0 pl-0.5 text-xs text-muted tabular-nums">
          {position + 1} / {project.materials.length}
        </span>
        <IconButton
          label={t('page_models.previous')}
          className="size-7 rounded-[9px] bg-field! enabled:hover:shade"
          onClick={() => onMove(-1)}
        >
          <ChevronLeft16Regular aria-hidden />
        </IconButton>
        <IconButton
          label={t('page_models.next')}
          className="size-7 rounded-[9px] bg-field! enabled:hover:shade"
          onClick={() => onMove(1)}
        >
          <ChevronRight16Regular aria-hidden />
        </IconButton>
        <IconButton
          label={t('page_models.remove_recording')}
          className="size-7 rounded-[9px] bg-field! enabled:hover:shade"
          disabled={busy}
          onClick={() => void remove()}
        >
          <Delete16Regular aria-hidden />
        </IconButton>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        <div className="flex shrink-0 items-center gap-3 rounded-[14px] bg-field px-3 py-2.5">
          <PlayButton
            size={40}
            playing={player.playing}
            onClick={() => void player.toggle()}
            label={t('ui.play')}
            className="bg-pink"
          />
          <span className="flex h-11 min-w-0 flex-1 items-center overflow-hidden">
            <MiniWaveform
              path={path}
              peaks={peaks}
              width={220}
              height={40}
              color="--track"
              progress={player.progress}
              onSeek={player.seek}
            />
          </span>
          <span className="shrink-0 font-display text-xs font-bold text-fg tabular-nums">
            {item.duration != null ? `${item.duration.toFixed(1)}s` : ''}
          </span>
        </div>

        <div className="flex shrink-0 flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <SectionLabel oneLine>{t('page_models.text')}</SectionLabel>
            {status === 'problem' && (
              <TextBadge className="bg-danger-bg text-danger-text">
                {t('page_models.recording_problem')}
              </TextBadge>
            )}
            {status === 'review' && (
              <TextBadge className="bg-sound-soft text-sound-raw">
                {t('page_models.asr_differs')}
              </TextBadge>
            )}
            {status === 'language' && (
              <TextBadge className="bg-sound-soft text-sound-raw">
                {t('page_models.recording_language')}
              </TextBadge>
            )}
            {status === 'ok' && asr?.check_text && (
              <TextBadge className="bg-success-bg text-success-fg">
                {t('page_models.asr_agrees')}
              </TextBadge>
            )}
          </div>
          <CompactTagEditor
            aria-label={t('page_models.text')}
            value={draft.text}
            onChange={(text) => setDraft((value) => ({ ...value, text }))}
            onIssuesChange={(_issues, errors) => setBlocked(errors)}
          />
          {errorText && (
            <p className="m-0 text-xs font-bold break-words text-danger-text select-text">
              {errorText}
            </p>
          )}
          {status === 'language' && (
            <p className="m-0 text-xs font-bold break-words text-sound-raw">
              {t('page_models.not_japanese_note')}
            </p>
          )}
          {(status === 'review' || status === 'language') && asr?.check_text && (
            <p className="m-0 text-xs break-words text-fg-4">
              {t('page_models.check_reading')}{' '}
              <span lang="ja" className="font-ja select-text">
                {asr.check_text}
              </span>
            </p>
          )}
          <span className="text-xs text-muted">{t('page_models.text_hint')}</span>
        </div>

        <VoiceCaption project={project} busy={busy} />

        <div className="flex shrink-0 flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <SectionLabel oneLine>{t('page_models.style_caption')}</SectionLabel>
            <button
              type="button"
              onClick={() => setAdding('')}
              className="ml-auto shrink-0 border-0 bg-transparent p-0 text-xs font-bold whitespace-nowrap text-accent-text underline"
            >
              {t('page_models.add_style_caption')}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {draft.style_captions.map((caption) => (
              <span
                key={caption}
                className="inline-flex h-[30px] max-w-full items-center gap-1 rounded-pill bg-accent-soft pr-1 pl-3 text-[12.5px] font-bold text-accent-soft-fg"
              >
                <span className="min-w-0 truncate" title={caption}>
                  {caption}
                </span>
                <button
                  type="button"
                  aria-label={t('page_models.remove_style_caption', { caption })}
                  onClick={() =>
                    setDraft((value) => ({
                      ...value,
                      style_captions: value.style_captions.filter((entry) => entry !== caption),
                    }))
                  }
                  className="flex size-[22px] shrink-0 items-center justify-center rounded-pill border-0 bg-transparent p-0 text-accent-soft-fg hover:bg-field/50"
                >
                  <Dismiss12Regular aria-hidden />
                </button>
              </span>
            ))}
            {adding !== null && (
              <input
                ref={(element) => element?.focus()}
                value={adding}
                aria-label={t('page_models.new_style_caption')}
                placeholder={t('page_models.style_caption_placeholder')}
                onChange={(event) => setAdding(event.target.value)}
                onBlur={addCaption}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') addCaption()
                  if (event.key === 'Escape') setAdding(null)
                }}
                className="h-[30px] min-w-40 flex-1 rounded-pill border-0 bg-field px-3 text-[12.5px] font-medium text-fg outline-none focus:shadow-[inset_0_0_0_1.5px_var(--accent)]"
              />
            )}
          </div>
          <span className="text-xs text-muted">{t('page_models.style_caption_hint')}</span>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 pt-1">
        {/* The label stays on one line; the buttons move below it when both do not fit. */}
        <Checkbox
          className="flex-auto whitespace-nowrap"
          label={t('page_models.included')}
          checked={draft.included}
          onCheckedChange={(included) => setDraft((value) => ({ ...value, included }))}
        />
        <div className="ml-auto flex gap-2">
          <Button
            size="pill"
            className="bg-field!"
            disabled={busy || !onRetranscribe}
            onClick={onRetranscribe}
          >
            {t('page_models.retranscribe')}
          </Button>
          <Button
            variant="primary"
            size="pill"
            disabled={(!dirty && !item.needs_review) || saving || blocked || busy}
            onClick={() => void save()}
          >
            {t('page_models.save')}
            <span className="font-display text-[11px] font-semibold opacity-70">Ctrl+S</span>
          </Button>
        </div>
      </div>
    </section>
  )
}

/** The pill beside the text's title; it elides where the title leaves too little room. */
function TextBadge({ className, children }: { className: string; children: string }) {
  return (
    <span
      className={cn(
        'ml-auto min-w-0 truncate rounded-pill px-2 py-0.5 text-[11.5px] font-bold',
        className,
      )}
      title={children}
    >
      {children}
    </span>
  )
}

/** The model's voice description, shared by every recording; saved when the field is left. */
function VoiceCaption({ project, busy }: { project: Project; busy: boolean }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const first = project.voice_captions[0] ?? ''
  const [value, setValue] = useState(first)
  const [shown, setShown] = useState(first)
  if (shown !== first) {
    setShown(first)
    setValue(first)
  }

  const commit = async () => {
    const text = value.trim()
    if (text === first) return
    const rest = project.voice_captions.slice(1)
    try {
      const result = await setVoiceCaptions(project.id, text ? [text, ...rest] : rest)
      client.setQueryData(
        projectKeys.detail(project.id),
        (old: Project | undefined) => old && { ...old, voice_captions: result.captions },
      )
      void client.invalidateQueries({ queryKey: projectKeys.all })
    } catch (error) {
      setValue(first)
      showApiError(t, t('page_models.save_failed'), error)
    }
  }

  return (
    <div className="flex shrink-0 flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <SectionLabel oneLine>{t('page_models.voice_caption')}</SectionLabel>
        <span
          className="min-w-0 flex-1 truncate text-right text-xs text-muted"
          title={t('page_models.voice_caption_shared')}
        >
          {t('page_models.voice_caption_shared')}
        </span>
      </div>
      <input
        value={value}
        disabled={busy}
        aria-label={t('page_models.voice_caption')}
        placeholder={t('page_models.voice_caption_placeholder')}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        className="h-[42px] w-full min-w-0 rounded-[12px] border-0 bg-field px-3 text-[13px] font-medium text-fg outline-none placeholder:text-faint focus:shadow-[inset_0_0_0_1.5px_var(--accent)] disabled:opacity-50"
      />
      {project.voice_captions.length > 1 && (
        <span className="text-xs text-muted">
          {t('page_models.voice_caption_more', { count: project.voice_captions.length - 1 })}
        </span>
      )}
    </div>
  )
}
