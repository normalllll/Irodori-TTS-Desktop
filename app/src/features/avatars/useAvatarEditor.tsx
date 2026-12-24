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
 * Choosing, cropping and removing the picture of `owner`. `dialog` is the crop dialog, to be
 * rendered by the page that offers `change`.
 */
export function useAvatarEditor(owner: AvatarOwner) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [path, setPath] = useState<string | null>(null)

  // A project's picture is also every trained model's, so both lists are read again.
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: projectKeys.all }),
      client.invalidateQueries({ queryKey: loraModelKeys.all }),
    ])

  const change = async () => {
    const chosen = await pickFiles({
      filters: [{ name: t('page_models.avatar_files'), extensions: IMAGE_EXTENSIONS }],
    })
    if (chosen?.[0]) setPath(chosen[0])
  }

  const reset = async () => {
    try {
      await removeAvatar(owner)
      await refresh()
    } catch (error) {
      showApiError(t, t('page_models.avatar_failed'), error)
    }
  }

  const dialog = (
    <AvatarDialog
      path={path}
      onClose={() => setPath(null)}
      onSave={async (source, crop) => {
        try {
          await setAvatar(owner, source, crop)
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
