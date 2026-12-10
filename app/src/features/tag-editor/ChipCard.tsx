import { Popover } from '@base-ui/react/popover'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Chip } from './Chip'
import { byUsefulness, dictionary, phraseLabel, type Phrase, type UiLanguage } from './dictionary'
import { categoryLabel } from './messages'
import { chipInfo } from './tags'

const SIMILAR_LIMIT = 8

/** Phrases from the group of the tag's first known phrase, of the same category, common first. */
export function similarPhrases(content: string): Phrase[] {
  const info = chipInfo(content, 'en')
  const first = info.phrases.find(({ phrase }) => phrase)?.phrase
  if (!first?.group) return []
  const used = new Set(info.phrases.map(({ text }) => text.toLowerCase()))
  return dictionary.phrases
    .filter(
      (phrase) =>
        phrase.group === first.group &&
        phrase.category === first.category &&
        !used.has(phrase.en.toLowerCase()),
    )
    .sort(byUsefulness)
    .slice(0, SIMILAR_LIMIT)
}

export interface ChipCardTarget {
  /** The tag's text, with its brackets. */
  raw: string
  anchor: Element
}

/** The card a clicked chip opens: what the tag is, and ways to change or remove it. */
export function ChipCard({
  target,
  language,
  onClose,
  onReplace,
}: {
  target: ChipCardTarget | null
  language: UiLanguage
  onClose: () => void
  onReplace: (text: string, phrase?: Phrase) => void
}) {
  return (
    <Popover.Root open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={target?.anchor}
          side="bottom"
          align="start"
          sideOffset={10}
          collisionPadding={12}
          className="z-40"
        >
          <Popover.Popup className="flex w-[min(420px,calc(100vw-24px))] flex-col gap-2.5 rounded-card bg-raised p-3.5 shadow-popover outline-none transition-[opacity,transform] duration-150 data-ending-style:opacity-0 data-starting-style:translate-y-1 data-starting-style:opacity-0">
            {target && (
              <CardBody
                key={target.raw}
                raw={target.raw}
                language={language}
                onReplace={onReplace}
                onClose={onClose}
              />
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

function CardBody({
  raw,
  language,
  onReplace,
  onClose,
}: {
  raw: string
  language: UiLanguage
  onReplace: (text: string, phrase?: Phrase) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(raw)
  const content = raw.slice(1, -1)
  const info = chipInfo(content, language)
  const similar = similarPhrases(content)

  return (
    <>
      <div className="flex items-center gap-2.5">
        <Chip category={info.category}>{categoryLabel(t, info.category)}</Chip>
        <span className="flex min-w-0 flex-1 flex-col">
          <Popover.Title className="m-0 truncate text-sm font-black text-fg">
            {info.label}
          </Popover.Title>
          <span className="truncate font-mono text-xs text-muted">{raw}</span>
        </span>
        {!editing && (
          <>
            <Button size="sm" onClick={() => setEditing(true)}>
              {t('tag_editor.edit_raw')}
            </Button>
            <Button
              size="sm"
              className="bg-danger-bg! text-danger-strong"
              onClick={() => onReplace('')}
            >
              {t('tag_editor.delete')}
            </Button>
          </>
        )}
      </div>
      {editing && (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (draft === raw) onClose()
            else onReplace(draft)
          }}
        >
          <input
            // The card opens on a click; editing starts with the text ready to change.
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label={t('tag_editor.edit_raw')}
            spellCheck={false}
            className="h-8 min-w-0 flex-1 rounded-control-sm border-0 bg-fill px-2.5 font-mono text-[13px] text-fg outline-none focus-visible:outline-2 focus-visible:outline-accent"
          />
          <Button size="sm" variant="primary" type="submit">
            {t('tag_editor.apply')}
          </Button>
          <Button size="sm" onClick={() => setEditing(false)}>
            {t('tag_editor.cancel')}
          </Button>
        </form>
      )}
      <div className="h-px bg-fill-strong" />
      <div className="text-xs font-bold text-fg-4">{t('tag_editor.similar')}</div>
      {similar.length === 0 ? (
        <p className="m-0 text-xs text-muted">{t('tag_editor.no_similar')}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {similar.map((phrase) => (
            <button
              key={phrase.en}
              type="button"
              title={phrase.en}
              className="border-0 bg-transparent p-0"
              onClick={() => onReplace(`[${phrase.en}]`, phrase)}
            >
              <Chip category={phrase.category} className="h-7 hover:brightness-95">
                {phraseLabel(phrase, language)}
              </Chip>
            </button>
          ))}
        </div>
      )}
    </>
  )
}
