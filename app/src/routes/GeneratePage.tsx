import { useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BASE_MODEL, generationBody } from '@/api/generation'
import { apiErrorMessage } from '@/api/messages'
import { Button } from '@/components/ui/button'
import { BatchDialog } from '@/features/generate/BatchDialog'
import { GenerateButton } from '@/features/generate/GenerateButton'
import { GuidancePanel } from '@/features/generate/GuidancePanel'
import { OutputPanel } from '@/features/generate/OutputPanel'
import {
  flushSaves,
  useHistory,
  useLoraModels,
  useModelSettings,
} from '@/features/generate/queries'
import { RecentPanel } from '@/features/generate/RecentPanel'
import { effectiveSettings, missingReferences } from '@/features/generate/settings'
import { SourcePanel } from '@/features/generate/SourcePanel'
import { useGenerateStore } from '@/features/generate/store'
import { useBatch } from '@/features/generate/useBatch'
import { useGeneration } from '@/features/generate/useGeneration'
import { useRecordActions } from '@/features/generate/useRecordActions'
import { useShortWindow } from '@/features/generate/useShortWindow'
import { ModelPicker } from '@/features/generate/ModelPicker'
import { EXAMPLE_TEXT } from '@/features/tag-editor/example'
import { TagEditor } from '@/features/tag-editor/TagEditor'

/** Runs `submit` on Ctrl+Enter, before the editor takes the key as a new line. */
function useSubmitKey(submit: () => void) {
  const latest = useRef(submit)
  useEffect(() => {
    latest.current = submit
  })
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.isComposing) return
      // A dialog or popover that is open has the keyboard.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) latest.current()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [])
}

export function GeneratePage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const search = useSearch({ from: '/generate' })
  const short = useShortWindow()

  const text = useGenerateStore((state) => state.text)
  const setText = useGenerateStore((state) => state.setText)
  const stored = useGenerateStore((state) => state.loraModelId)
  const setLoraModel = useGenerateStore((state) => state.setLoraModel)
  const outputId = useGenerateStore((state) => state.outputId)
  const [blocked, setBlocked] = useState(false)
  const [batchOpen, setBatchOpen] = useState(false)

  const loraModels = useLoraModels()
  const history = useHistory()
  // A model that was deleted or renamed away falls back to the base model.
  const loraModelId =
    loraModels.data && !loraModels.data.some((loraModel) => loraModel.id === stored)
      ? BASE_MODEL
      : stored
  const loraModel = useModelSettings(loraModelId)
  const generation = useGeneration()
  const records = history.data ?? []
  const batch = useBatch(records)
  const actions = useRecordActions(loraModels.data ?? [], generation)

  // Another page navigated here to use a model.
  useEffect(() => {
    if (!search.loraModel || !loraModels.data) return
    if (loraModels.data.some((item) => item.id === search.loraModel)) setLoraModel(search.loraModel)
    void navigate({ to: '/generate', search: {}, replace: true })
  }, [search.loraModel, loraModels.data, setLoraModel, navigate])

  const selectLoraModel = (id: string) => {
    flushSaves()
    setLoraModel(id)
  }

  const missing = missingReferences(loraModel.settings) && loraModel.mode === 'reference'
  const disabled = blocked || !text.trim() || !loraModel.ready || missing

  const generate = () => {
    if (disabled || generation.running) return
    void generation.start(
      generationBody(text, loraModelId, effectiveSettings(loraModel.settings, loraModel.mode)),
    )
  }
  useSubmitKey(generate)

  const shown = records.find((record) => record.id === outputId) ?? records[0] ?? null
  const failure = loraModel.error ?? loraModels.error
  const notice = failure
    ? apiErrorMessage(t, failure)
    : missing
      ? t('page_generate.remove_missing')
      : generation.error

  return (
    <div className="flex h-full min-h-0 min-w-0 gap-[18px]">
      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        <header className="flex min-w-0 items-center gap-4">
          <h1 className="m-0 shrink-0 text-[26px] leading-9 font-bold">
            {t('app_shell.nav_generate')}
          </h1>
          <ModelPicker
            loraModels={loraModels.data ?? []}
            loraModelId={loraModelId}
            onSelect={selectLoraModel}
          />
          <span className="flex-1" />
          <span className="shrink-0 text-xs font-medium text-muted">
            {t('tag_editor.shortcut')}
          </span>
        </header>

        {/* The editor has a fill of its own, on which its current line is lit a step lighter. */}
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-fill [--row-active:var(--row-active-on-fill)]">
          <TagEditor
            value={text}
            onChange={setText}
            onIssuesChange={(_issues, hasErrors) => setBlocked(hasErrors)}
            footer={
              <>
                {/* A line of its own: beside the buttons a small window leaves room for two words. */}
                {notice && (
                  <p
                    role="alert"
                    className="m-0 line-clamp-2 shrink-0 px-5 pt-2 text-right text-xs font-bold text-balance break-words text-danger-text"
                    title={notice}
                  >
                    {notice}
                  </p>
                )}
                <div
                  className={`flex shrink-0 items-center gap-2.5 pr-4 pl-5 ${short ? 'py-2' : 'pt-3.5 pb-4'}`}
                >
                  <Button onClick={() => setText(EXAMPLE_TEXT)}>
                    {t('tag_editor.fill_example')}
                  </Button>
                  <Button onClick={() => setText('')}>{t('tag_editor.clear')}</Button>
                  <Button title={t('page_generate.batch_title')} onClick={() => setBatchOpen(true)}>
                    {t('page_generate.batch_open')}
                  </Button>
                  <div className="min-w-0 flex-1 text-right">
                    {!notice && generation.stage && (
                      <p
                        role="status"
                        className="m-0 line-clamp-2 text-xs font-medium break-words text-muted"
                      >
                        {generation.stage}
                      </p>
                    )}
                  </div>
                  <GenerateButton
                    generation={generation}
                    disabled={disabled}
                    compact={short}
                    onGenerate={generate}
                  />
                </div>
              </>
            }
          />
        </section>

        <OutputPanel record={shown} />
      </div>

      <aside
        aria-label={t('page_generate.parameters')}
        className="well scrollbar-clear-corner flex w-[324px] shrink-0 flex-col gap-1 overflow-x-hidden overflow-y-auto py-1.5 tight:gap-0 tight:py-1"
      >
        <SourcePanel loraModel={loraModel} />
        <GuidancePanel loraModel={loraModel} />
        <RecentPanel
          records={history.data}
          error={history.error}
          shownId={shown?.id ?? null}
          actions={actions}
          running={generation.running}
        />
      </aside>

      <BatchDialog
        open={batchOpen}
        onOpenChange={setBatchOpen}
        batch={batch}
        ready={loraModel.ready && !missing}
        onStart={(items) =>
          void batch.start(
            loraModelId,
            effectiveSettings(loraModel.settings, loraModel.mode),
            items,
          )
        }
      />
    </div>
  )
}
