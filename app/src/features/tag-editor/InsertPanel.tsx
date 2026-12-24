import { Popover } from '@base-ui/react/popover'
import { Search16Regular } from '@fluentui/react-icons'
import { Fragment, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Chip } from './Chip'
import {
  dictionary,
  phraseLabel,
  sectionsOf,
  type Category,
  type Phrase,
  type PhraseEntry,
  type PhraseSection,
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
const SEARCH_LIMIT = 200

function tabsFor(category: Category) {
  return dictionary.groups.filter((group) =>
    dictionary.phrases.some((phrase) => phrase.group === group.id && phrase.category === category),
  )
}

const LINK =
  'shrink-0 cursor-pointer rounded-control border-0 bg-transparent px-2 py-0.5 text-xs font-bold text-muted hover:bg-fill hover:text-fg'

/** Phrases in two columns. The other spellings of one open below it. */
function Entries({
  entries,
  language,
  onPick,
}: {
  entries: PhraseEntry[]
  language: UiLanguage
  onPick: (phrase: Phrase) => void
}) {
  const { t } = useTranslation()
  const [opened, setOpened] = useState<string | null>(null)

  /** The spellings of the opened phrase, under the row that ends with this entry. */
  const spellingsUnder = (last: number) => {
    const entry = entries.slice(last - (last % 2), last + 1).find((e) => e.phrase.en === opened)
    return (
      entry && (
        <div className="col-span-2 mb-1 flex flex-wrap gap-1 rounded-control bg-fill p-1.5">
          {entry.others.map((other) => (
            <button
              key={other.en}
              type="button"
              onClick={() => onPick(other)}
              className="h-7 cursor-pointer rounded-tag border-0 bg-raised px-2.5 font-mono text-xs text-fg-2 hover:text-fg"
            >
              {other.en}
            </button>
          ))}
        </div>
      )
    )
  }

  return (
    <div className="grid grid-cols-2 gap-x-1">
      {entries.map(({ phrase, others }, index) => (
        <Fragment key={phrase.en}>
          <div className="flex min-w-0 items-center rounded-control hover:bg-fill">
            <button
              type="button"
              title={phrase.en}
              onClick={() => onPick(phrase)}
              className="grid h-9 min-w-0 flex-1 cursor-pointer grid-cols-[minmax(0,auto)_minmax(0,1fr)] items-center gap-2 border-0 bg-transparent px-2 text-left"
            >
              <Chip category={phrase.category} className="max-w-[150px] justify-self-start">
                {phraseLabel(phrase, language)}
              </Chip>
              {language === 'zh' && (
                <span className="truncate font-mono text-xs text-muted">{phrase.en}</span>
              )}
            </button>
            {others.length > 0 && (
              <button
                type="button"
                aria-expanded={opened === phrase.en}
                aria-label={t('tag_editor.other_spellings', {
                  count: others.length,
                  phrase: phraseLabel(phrase, language),
                })}
                title={others.map((other) => other.en).join('\n')}
                onClick={() => setOpened(opened === phrase.en ? null : phrase.en)}
                className={cn(LINK, opened === phrase.en && 'bg-fill-strong text-fg')}
              >
                +{others.length}
              </button>
            )}
          </div>
          {(index % 2 === 1 || index === entries.length - 1) && spellingsUnder(index)}
        </Fragment>
      ))}
    </div>
  )
}

/** One part of a group: its common phrases, and the rest on request. */
function Section({
  section,
  language,
  onPick,
}: {
  section: PhraseSection
  language: UiLanguage
  onPick: (phrase: Phrase) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { part, common, more } = section
  const toggle = more.length > 0 && (
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={LINK}>
      {open ? t('tag_editor.show_less') : t('tag_editor.show_more', { count: more.length })}
    </button>
  )
  return (
    <section className="flex flex-col gap-0.5" aria-label={part?.[language]}>
      {part && (
        <div className="flex items-center justify-between gap-2 px-2">
          <h3 className="m-0 min-w-0 truncate text-xs font-bold text-muted">{part[language]}</h3>
          {toggle}
        </div>
      )}
      <Entries entries={open ? [...common, ...more] : common} language={language} onPick={onPick} />
      {!part && <div className="flex justify-center">{toggle}</div>}
    </section>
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
    if (!query.trim()) return recent
    return searchPhrases(query, {
      limit: SEARCH_LIMIT,
      filter: (phrase) => phrase.category === category,
    })
  }, [category, query, recent])
  const sections = useMemo(() => (tab === RECENT ? [] : sectionsOf(tab, category)), [category, tab])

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
            <div
              key={query.trim() ? 'search' : tab}
              className="scrollbar-clear-corner max-h-[min(340px,50vh)] overflow-y-auto"
            >
              {query.trim() || tab === RECENT ? (
                phrases.length === 0 ? (
                  <p className="m-0 px-3 py-4 text-center text-xs text-muted">
                    {t(query.trim() ? 'tag_editor.no_match' : 'tag_editor.no_recent')}
                  </p>
                ) : (
                  <Entries
                    entries={phrases.map((phrase) => ({ phrase, others: [] }))}
                    language={language}
                    onPick={pick}
                  />
                )
              ) : (
                <div className="flex flex-col gap-3">
                  {sections.map((section) => (
                    <Section
                      key={section.part?.id ?? tab}
                      section={section}
                      language={language}
                      onPick={pick}
                    />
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
