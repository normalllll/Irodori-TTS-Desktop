import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { TextField } from '@/components/ui/text-field'

/** Asks for the name of something. `onSave` answers whether it was taken; the dialog stays
 * open otherwise. */
export function NameDialog({
  title,
  label,
  initial,
  maxLength = 200,
  onSave,
  onClose,
}: {
  title: string
  label: string
  initial: string
  maxLength?: number
  onSave: (name: string) => Promise<boolean>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState(initial)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (!name.trim() || saving) return
    setSaving(true)
    if (await onSave(name.trim())) onClose()
    else setSaving(false)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      footer={
        <>
          <DialogClose render={<Button size="pill">{t('ui.cancel')}</Button>} />
          <Button
            variant="primary"
            size="pill"
            disabled={!name.trim() || saving}
            onClick={() => void save()}
          >
            {t('page_models.save')}
          </Button>
        </>
      }
    >
      <TextField
        label={label}
        value={name}
        maxLength={maxLength}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && void save()}
      />
    </Dialog>
  )
}
