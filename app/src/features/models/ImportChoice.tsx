import { useTranslation } from 'react-i18next'
import { isMessage, translateMessage } from '@/api/messages'
import type { ImportCandidate } from '@/api/loraModels'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/components/ui/cn'

/** The models of a package, to choose which to import; one that cannot be used says why. */
export function ImportChoice({
  candidates,
  chosen,
  disabled,
  onChange,
}: {
  candidates: readonly ImportCandidate[]
  chosen: readonly string[]
  disabled?: boolean
  onChange: (folders: string[]) => void
}) {
  const { t } = useTranslation()
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {candidates.map(({ folder, name, problem }) => {
        const reason = problem && isMessage(problem) ? translateMessage(t, problem) : null
        return (
          <li key={folder} className={cn('rounded-[12px] bg-fill px-3 py-2.5')}>
            <Checkbox
              className="items-start"
              disabled={disabled || !!reason}
              checked={chosen.includes(folder)}
              onCheckedChange={(checked) =>
                onChange(checked ? [...chosen, folder] : chosen.filter((item) => item !== folder))
              }
              label={
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className={cn('break-words', reason && 'text-muted')}>{name}</span>
                  {folder && folder !== name && (
                    <span className="text-xs font-medium break-all text-muted">{folder}</span>
                  )}
                  {reason && (
                    <span className="text-xs font-bold break-words text-sound-raw">{reason}</span>
                  )}
                </span>
              }
            />
          </li>
        )
      })}
    </ul>
  )
}
