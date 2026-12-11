import { Popover } from '@base-ui/react/popover'
import { Search16Regular } from '@fluentui/react-icons'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Chip } from './Chip'
import {
  byUsefulness,
  dictionary,
  phraseLabel,
  type Category,
  type Phrase,
  type UiLanguage,
} from './dictionary'
import { recentPhrases } from './recent'
import { searchPhrases } from './search'

const BUTTON_STYLES: Record<Category, string> = {
  tone: 'bg-tone-bg text-tone-fg',
  sound: 'bg-sound-bg text-sound-fg',
  pause: '',
}

const RECENT = 'recent'

function tabsFor(category: Category) {
  return dictionary.groups.filter((group) =>
    dictionary.phrases.some((phrase) => phrase.group === group.id && phrase.category === category),
  )
}

/** A toolbar button whose popover lists the phrases of one category, to insert at the cursor. */
export function InsertPanel({
  category,
  language,
  onPick,
}: {
  category: Category
  language: UiLanguage
  onPick: (phrase: Phrase) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState(RECENT)
  const [query, setQuery] = useState('')
  const groups = useMemo(() => tabsFor(category), [category])
  const [recent, setRecent] = useState<Phrase[]>([])

  const handleOpenChange = (next: boolean) => {
    if (next) {
      const used = recentPhrases()
        .map((text) => dictionary.phrase(text))
        .filter((phrase): phrase is Phrase => phrase?.category === category)
      setRecent(used)
      setTab(used.length > 0 ? RECENT : (groups[0]?.id ?? RECENT))
      setQuery('')
    }
    setOpen(next)
  }

  const phrases = useMemo(() => {
    if (query.trim()) {
      return searchPhrases(query, { limit: 40, filter: (phrase) => phrase.category === category })
    }
    if (tab === RECENT) return recent
    return dictionary.phrases
      .filter((phrase) => phrase.group === tab && phrase.category === category)
      .sort(byUsefulness)
  }, [category, query, recent, tab])

  const pick = (phrase: Phrase) => {
    setOpen(false)
    onPick(phrase)
  }

  const tabs = [
    { id: RECENT, name: t('tag_editor.recent') },
    ...groups.map((group) => ({ id: group.id, name: language === 'zh' ? group.zh : group.en })),
  ]

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        render={<Button className={BUTTON_STYLES[category]} />}
        // Keeps the editor's selection, which is where the phrase goes.
        onMouseDown={(event) => event.preventDefault()}
      >
        {t(`tag_editor.add_${category}`)}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-40"
        >
          <Popover.Popup
            aria-label={t(`tag_editor.panel_${category}`)}
            className="flex w-[min(520px,calc(100vw-24px))] flex-col gap-2.5 rounded-card bg-raised p-3 shadow-popover outline-none transition-[opacity,transform] duration-150 data-ending-style:opacity-0 data-starting-style:translate-y-1 data-starting-style:opacity-0"
          >
            <div className="flex items-start gap-2">
              <div
                role="tablist"
                className="flex min-w-0 flex-1 flex-wrap gap-0.5 rounded-control bg-fill-strong p-[3px]"
              >
                {tabs.map((item) => {
                  const selected = !query.trim() && item.id === tab
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => {
                        setQuery('')
                        setTab(item.id)
                      }}
                      className={cn(
                        'h-7 rounded-[8px] border-0 px-3 text-[12.5px] font-bold whitespace-nowrap transition-colors',
                        selected
                          ? 'bg-raised text-fg shadow-knob'
                          : 'bg-transparent text-muted hover:text-fg',
                      )}
                    >
                      {item.name}
                    </button>
                  )
                })}
              </div>
              <label className="flex h-[34px] w-32 shrink-0 items-center gap-1.5 rounded-control bg-fill px-2.5 text-muted">
                <Search16Regular aria-hidden className="shrink-0" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('tag_editor.search')}
                  aria-label={t('tag_editor.search')}
                  className="w-full min-w-0 border-0 bg-transparent text-[12.5px] font-medium text-fg outline-none"
                />
              </label>
            </div>
            <div className="scrollbar-clear-corner max-h-[min(320px,50vh)] overflow-y-auto rounded-card border border-border">
              {phrases.length === 0 ? (
                <p className="m-0 px-3 py-4 text-center text-xs text-muted">
                  {t(
                    tab === RECENT && !query.trim()
                      ? 'tag_editor.no_recent'
                      : 'tag_editor.no_match',
                  )}
                </p>
              ) : (
                <div className="grid grid-cols-2">
                  {phrases.map((phrase, index) => (
                    <button
                      key={phrase.en}
                      type="button"
                      title={phrase.en}
                      onClick={() => pick(phrase)}
                      className={cn(
                        'grid h-10 min-w-0 grid-cols-[minmax(0,auto)_minmax(0,1fr)] items-center gap-2.5 border-0 border-b border-fill-strong bg-raised px-3 text-left hover:bg-fill',
                        index % 2 === 0 && 'border-r',
                      )}
                    >
                      <Chip category={phrase.category} className="max-w-[140px] justify-self-start">
                        {phraseLabel(phrase, language)}
                      </Chip>
                      <span className="truncate font-mono text-xs text-muted">{phrase.en}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
