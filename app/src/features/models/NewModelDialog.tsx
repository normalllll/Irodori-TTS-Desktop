import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage } from '@/api/messages'
import {
  importCandidates,
  importLoraModel,
  loraModelKeys,
  type ImportCandidate,
} from '@/api/loraModels'
import { createProject, importProjectPackage, openProjectFolder, projectKeys } from '@/api/projects'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { TextField } from '@/components/ui/text-field'
import { pickFiles, pickFolder } from '@/platform/files'
import { ImportChoice } from './ImportChoice'
import type { ModelKey } from './ModelList'

/** Names a new model; also opens a project folder or imports a project or model package. */
export function NewModelDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: (key: ModelKey | null) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  // A package that holds several models: which of them to import.
  const [choice, setChoice] = useState<{
    source: string
    candidates: ImportCandidate[]
    chosen: string[]
  } | null>(null)

  const close = () => {
    setChoice(null)
    setError(null)
    onClose()
  }

  /** Runs `action` and opens the model it answers with; undefined leaves the dialog as it is. */
  const run = async (action: () => Promise<ModelKey | null | undefined>) => {
    setWorking(true)
    setError(null)
    try {
      const key = await action()
      await Promise.all([
        client.invalidateQueries({ queryKey: projectKeys.all }),
        client.invalidateQueries({ queryKey: loraModelKeys.all }),
      ])
      if (key === undefined) return
      setName('')
      setChoice(null)
      onCreated(key)
    } catch (failure) {
      setError(apiErrorMessage(t, failure))
    } finally {
      setWorking(false)
    }
  }

  const create = () => run(async () => `project:${(await createProject(name.trim())).id}` as const)

  const openFolder = () =>
    run(async () => {
      const folder = await pickFolder()
      if (!folder) return null
      const { projects } = await openProjectFolder(folder)
      const found = projects.find((project) =>
        project.root.toLowerCase().startsWith(folder.toLowerCase()),
      )
      return found ? (`project:${found.id}` as const) : null
    })

  const importProject = () =>
    run(async () => {
      const files = await pickFiles({
        filters: [{ name: t('page_models.project_package'), extensions: ['zip'] }],
      })
      if (!files?.[0]) return null
      return `project:${(await importProjectPackage(files[0])).id}` as const
    })

  const importModel = () =>
    run(async () => {
      const files = await pickFiles({
        filters: [
          { name: t('page_models.model_package'), extensions: ['zip', '7z', 'rar', 'json'] },
        ],
      })
      const source = files?.[0]
      if (!source) return null
      const { candidates } = await importCandidates(source)
      if (!candidates.length) throw new Error(t('page_models.nothing_to_import'))
      const usable = candidates.filter((candidate) => !candidate.problem)
      if (candidates.length === 1 && usable[0]) {
        return `lora:${(await importLoraModel(source, usable[0].folder)).id}` as const
      }
      setChoice({ source, candidates, chosen: usable.slice(0, 1).map((item) => item.folder) })
      return undefined
    })

  /** Imports what was chosen. A model that turns out unusable stays in the list with its
   * reason; the dialog closes once nothing is left to say. */
  const importChosen = () =>
    run(async () => {
      if (!choice) return undefined
      const failed = new Map<string, ImportCandidate['problem']>()
      let last: ModelKey | undefined
      for (const folder of choice.chosen) {
        try {
          last = `lora:${(await importLoraModel(choice.source, folder)).id}`
        } catch (failure) {
          failed.set(folder, apiErrorMessage(t, failure))
        }
      }
      if (!failed.size) return last
      setChoice({
        source: choice.source,
        chosen: [],
        candidates: choice.candidates
          .filter((item) => !choice.chosen.includes(item.folder) || failed.has(item.folder))
          .map((item) => ({ ...item, problem: failed.get(item.folder) ?? item.problem })),
      })
      return undefined
    })

  if (choice) {
    return (
      <Dialog
        open={open}
        onOpenChange={(next) => !next && close()}
        title={t('page_models.choose_models')}
        description={t('page_models.choose_models_hint')}
        footer={
          <>
            <Button size="pill" onClick={() => setChoice(null)}>
              {t('page_models.back')}
            </Button>
            <Button
              variant="primary"
              size="pill"
              disabled={!choice.chosen.length || working}
              onClick={() => void importChosen()}
            >
              {t('page_models.import_chosen', { count: choice.chosen.length })}
            </Button>
          </>
        }
      >
        <ImportChoice
          candidates={choice.candidates}
          chosen={choice.chosen}
          disabled={working}
          onChange={(chosen) => setChoice({ ...choice, chosen })}
        />
        {error && <p className="m-0 pt-3 text-xs font-bold text-danger-text">{error}</p>}
      </Dialog>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && close()}
      title={t('page_models.new_model')}
      description={t('page_models.new_model_hint')}
      footer={
        <>
          <DialogClose render={<Button size="pill">{t('ui.cancel')}</Button>} />
          <Button
            variant="primary"
            size="pill"
            disabled={!name.trim() || working}
            onClick={() => void create()}
          >
            {t('page_models.create')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label={t('page_models.model_name')}
          value={name}
          maxLength={200}
          error={error ?? undefined}
          placeholder={t('page_models.model_name_placeholder')}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && name.trim() && void create()}
        />
        <div className="flex flex-col gap-1.5 pt-2">
          <span className="text-xs font-bold text-muted">{t('page_models.open_or_import')}</span>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={working} onClick={() => void openFolder()}>
              {t('page_models.open_project')}
            </Button>
            <Button size="sm" disabled={working} onClick={() => void importProject()}>
              {t('page_models.import_project')}
            </Button>
            <Button size="sm" disabled={working} onClick={() => void importModel()}>
              {t('page_models.import_model')}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  )
}
