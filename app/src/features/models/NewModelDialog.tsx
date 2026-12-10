import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage } from '@/api/messages'
import { importCandidates, importVoice, voiceKeys } from '@/api/models'
import { createProject, importProjectPackage, openProjectFolder, projectKeys } from '@/api/projects'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { TextField } from '@/components/ui/text-field'
import { pickFiles, pickFolder } from '@/platform/files'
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

  const run = async (action: () => Promise<ModelKey | null>) => {
    setWorking(true)
    setError(null)
    try {
      const key = await action()
      await Promise.all([
        client.invalidateQueries({ queryKey: projectKeys.all }),
        client.invalidateQueries({ queryKey: voiceKeys.all }),
      ])
      setName('')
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
        filters: [{ name: t('page_models.model_package'), extensions: ['irovoice', 'zip'] }],
      })
      const source = files?.[0]
      if (!source) return null
      const { candidates } = await importCandidates(source)
      const usable = candidates.find((candidate) => !candidate.problem)
      if (!usable) {
        const problem = candidates[0]?.problem
        throw new Error(typeof problem === 'string' ? problem : t('page_models.nothing_to_import'))
      }
      return `voice:${(await importVoice(source, usable.folder)).id}` as const
    })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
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
        <div className="flex flex-col gap-1.5 border-t border-fill-strong pt-3.5">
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
