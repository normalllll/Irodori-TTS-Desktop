import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IMAGE_EXTENSIONS, removeAvatar, setAvatar, type AvatarOwner } from '@/api/avatars'
import { showApiError } from '@/api/messages'
import { loraModelKeys } from '@/api/loraModels'
import { projectKeys } from '@/api/projects'
import { pickFiles } from '@/platform/files'
import { AvatarDialog } from './AvatarDialog'

/**
 * Choosing, cropping and removing the picture of a project or LoRA model. `dialog` is the crop
 * dialog, to be rendered by the page that offers `change`.
 */
export function useAvatarEditor() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [chosen, setChosen] = useState<{ owner: AvatarOwner; path: string } | null>(null)

  // A project's picture is also every trained model's, so both lists are read again.
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: projectKeys.all }),
      client.invalidateQueries({ queryKey: loraModelKeys.all }),
    ])

  const change = async (owner: AvatarOwner) => {
    const files = await pickFiles({
      filters: [{ name: t('page_models.avatar_files'), extensions: IMAGE_EXTENSIONS }],
    })
    if (files?.[0]) setChosen({ owner, path: files[0] })
  }

  const reset = async (owner: AvatarOwner) => {
    try {
      await removeAvatar(owner)
      await refresh()
    } catch (error) {
      showApiError(t, t('page_models.avatar_failed'), error)
    }
  }

  const dialog = (
    <AvatarDialog
      path={chosen?.path ?? null}
      onClose={() => setChosen(null)}
      onSave={async (source, crop) => {
        if (!chosen) return false
        try {
          await setAvatar(chosen.owner, source, crop)
          await refresh()
          return true
        } catch (error) {
          showApiError(t, t('page_models.avatar_failed'), error)
          return false
        }
      }}
    />
  )

  return { change, reset, dialog }
}
