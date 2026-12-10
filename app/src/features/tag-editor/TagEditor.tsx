import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { ChipCard, type ChipCardTarget } from './ChipCard'
import { hasErrors, type Issue } from './checker'
import { tagCompletion } from './completion'
import {
  dictionary,
  scopeLabel,
  SCOPE_TAGS,
  uiLanguage,
  type Phrase,
  type UiLanguage,
} from './dictionary'
import {
  insertAtCursor,
  issuesField,
  lineAndColumn,
  setActiveTag,
  setViewMode,
  tagEditorConfig,
  tagExtensions,
  viewModeField,
  wrapSelection,
  type TagClick,
  type ViewMode,
} from './extension'
import { InsertPanel } from './InsertPanel'
import { issueText } from './messages'
import { rememberPhrases } from './recent'
import { countSpoken, countTags, estimateSeconds } from './tags'
import './tagEditor.css'

/** The longest speech the model makes in one go, in seconds. */
export const SPEECH_LIMIT = 60

interface Status {
  line: number
  column: number
  selected: number
  chars: number
  tags: number
  seconds: number
}

function readStatus(state: EditorState): Status {
  const { main } = state.selection
  const [line, column] = lineAndColumn(state, main.head)
  const text = state.doc.toString()
  return {
    line,
    column,
    selected: countSpoken(state.sliceDoc(main.from, main.to)),
    chars: countSpoken(text),
    tags: countTags(text),
    seconds: estimateSeconds(text),
  }
}

export interface TagEditorProps {
  value: string
  onChange: (value: string) => void
  /** Called with the issues of every check; generation is blocked while any is an error. */
  onIssuesChange?: (issues: Issue[], hasErrors: boolean) => void
  /** The row under the status bar. */
  footer?: ReactNode
}

/** The text editor of the generate page: tags show as chips, with completion and checking. */
export function TagEditor({ value, onChange, onIssuesChange, footer }: TagEditorProps) {
  const { t, i18n } = useTranslation()
  const language = uiLanguage(i18n.language)
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const config = useRef(new Compartment())
  const [status, setStatus] = useState<Status>(() => readStatus(EditorState.create({ doc: value })))
  const [issues, setIssues] = useState<Issue[]>([])
  const [mode, setMode] = useState<ViewMode>('tags')
  // The state the problem list was drawn from, so its positions match its issues.
  const [snapshot, setSnapshot] = useState<EditorState | null>(null)
  const [card, setCard] = useState<(ChipCardTarget & { from: number; to: number }) | null>(null)

  // Callbacks change on every render; the editor reads them through refs.
  const latest = useRef({ onChange, onIssuesChange })
  useEffect(() => {
    latest.current = { onChange, onIssuesChange }
  })

  const configExtension = (language: UiLanguage): Extension => [
    tagEditorConfig.of({
      language,
      dictionary,
      missingEnd: t('tag_editor.missing_end'),
      commonMark: t('tag_editor.common'),
      onTagClick: (click: TagClick) => openCard(click),
    }),
    EditorView.editorAttributes.of({
      style: `--tag-completion-hint: ${JSON.stringify(t('tag_editor.completion_hint'))}`,
    }),
    EditorView.contentAttributes.of({ 'aria-label': t('tag_editor.editor_label') }),
  ]

  const openCard = (click: TagClick) => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: setActiveTag.of(click.from) })
    setCard({ raw: view.state.sliceDoc(click.from, click.to), anchor: click.element, ...click })
  }

  useEffect(() => {
    if (!host.current) return
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          config.current.of(configExtension(language)),
          tagExtensions(),
          tagCompletion(),
          EditorView.contentAttributes.of({ lang: 'ja', spellcheck: 'false' }),
          EditorView.updateListener.of((update) => {
            const { state } = update
            if (
              update.docChanged ||
              update.selectionSet ||
              update.transactions.some((tr) => tr.effects.length)
            ) {
              setStatus(readStatus(state))
            }
            if (update.docChanged) latest.current.onChange(state.doc.toString())
            if (
              update.docChanged ||
              update.startState.field(viewModeField) !== state.field(viewModeField)
            ) {
              setSnapshot(state)
            }
            if (update.startState.field(issuesField) !== state.field(issuesField)) {
              const found = state.field(issuesField).issues
              setIssues(found)
              latest.current.onIssuesChange?.(found, hasErrors(found))
            }
            if (update.startState.field(viewModeField) !== state.field(viewModeField)) {
              setMode(state.field(viewModeField))
            }
          }),
        ],
      }),
    })
    viewRef.current = view
    setSnapshot(view.state)
    const found = view.state.field(issuesField).issues
    setIssues(found)
    latest.current.onIssuesChange?.(found, hasErrors(found))
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // The editor is created once; later values arrive through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: config.current.reconfigure(configExtension(language)) })
    // `t` changes with the language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, t])

  // A value set from outside (an example, clearing) replaces the text as one undoable step.
  useEffect(() => {
    const view = viewRef.current
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        selection: { anchor: value.length },
        userEvent: 'input.replace',
      })
    }
  }, [value])

  const run = (spec: Parameters<EditorView['dispatch']>[0] | null) => {
    const view = viewRef.current
    if (!view || !spec) return
    view.dispatch(spec)
    view.focus()
  }

  const insertPhrase = (phrase: Phrase) => {
    const view = viewRef.current
    if (!view) return
    run(insertAtCursor(view.state, `[${phrase.en}]`))
    rememberPhrases([phrase.en])
  }

  const closeCard = () => {
    viewRef.current?.dispatch({ effects: setActiveTag.of(null) })
    setCard(null)
    viewRef.current?.focus()
  }

  const replaceCard = (text: string, phrase?: Phrase) => {
    const view = viewRef.current
    if (!view || !card) return
    view.dispatch({
      changes: { from: card.from, to: card.to, insert: text },
      selection: { anchor: card.from + text.length },
      effects: setActiveTag.of(null),
      userEvent: text ? 'input.replace' : 'delete',
    })
    if (phrase) rememberPhrases([phrase.en])
    setCard(null)
    view.focus()
  }

  const applyFix = (issue: Issue) => {
    if (!issue.fix) return
    const { start, end, text } = issue.fix
    run({ changes: { from: start, to: end, insert: text }, userEvent: 'input.fix' })
  }

  const switchMode = (next: ViewMode) => {
    if (card) closeCard()
    run({ effects: setViewMode.of(next) })
  }

  // The problem list takes room from the editor when it appears or grows; the cursor stays in view.
  const problemRows = Math.min(issues.length, 3)
  useLayoutEffect(() => {
    const view = viewRef.current
    if (view) view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) })
  }, [problemRows])

  const errors = hasErrors(issues)
  const over = status.seconds > SPEECH_LIMIT

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        role="toolbar"
        aria-label={t('tag_editor.toolbar')}
        className="flex min-h-[52px] shrink-0 flex-wrap items-center gap-1.5 border-b border-fill-strong px-3.5 py-2.5"
      >
        <InsertPanel category="tone" language={language} onPick={insertPhrase} />
        <InsertPanel category="sound" language={language} onPick={insertPhrase} />
        <InsertPanel category="pause" language={language} onPick={insertPhrase} />
        {status.selected > 0 && mode === 'tags' && (
          <>
            <span className="mx-2 h-5 w-px bg-border" />
            <span className="text-xs font-bold whitespace-nowrap text-fg-2">
              {t('tag_editor.selection_scopes', { count: status.selected })}
            </span>
            {SCOPE_TAGS.map((tag) => {
              const scope = dictionary.scope(tag)
              const label = scope ? scopeLabel(scope, language) : tag
              return (
                <Button
                  key={tag}
                  className="h-[30px] bg-scope-bg px-2.5 text-scope-fg"
                  aria-label={t('tag_editor.wrap_scope', { scope: label })}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => viewRef.current && run(wrapSelection(viewRef.current.state, tag))}
                >
                  {label}
                </Button>
              )
            })}
          </>
        )}
      </div>

      <div ref={host} className="flex min-h-[88px] flex-1 flex-col overflow-hidden" />

      {snapshot && issues.length > 0 && (
        <ul
          aria-label={t('tag_editor.problems')}
          // In a low window the list gives up rows before the editor or the buttons do.
          className="m-0 max-h-[126px] min-h-[42px] list-none overflow-y-auto border-t border-fill-strong p-0"
        >
          {issues.map((issue, index) => {
            const text = issueText(issue, snapshot.doc.toString(), t, language)
            const [line, column] = lineAndColumn(snapshot, issue.start)
            return (
              <li
                key={`${issue.code}-${issue.start}-${index}`}
                className="flex h-[42px] items-center gap-2.5 border-b border-fill-strong py-0 pr-2 pl-5 last:border-b-0"
              >
                <span
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    issue.severity === 'error' && 'bg-danger-fg',
                    issue.severity === 'warning' && 'bg-sound-dot',
                    issue.severity === 'info' && 'bg-faint',
                  )}
                />
                <span className="w-10 shrink-0 font-mono text-[11.5px] text-muted">
                  {line}:{column}
                </span>
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-[13px]',
                    issue.severity === 'error'
                      ? 'font-bold text-danger-text'
                      : 'font-medium text-fg-2',
                  )}
                  title={text.message}
                >
                  {text.message}
                </span>
                {text.fix && (
                  <Button
                    size="sm"
                    variant="primary"
                    className="rounded-[8px]"
                    onClick={() => applyFix(issue)}
                  >
                    {text.fix}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {/* What a narrow editor cannot show goes by its own width, so the view switch stays. */}
      <div className="@container flex h-[34px] shrink-0 items-center gap-3.5 overflow-hidden border-t border-fill-strong bg-footer pr-3.5 pl-5 font-mono text-[11.5px] whitespace-nowrap text-muted">
        <span>{t('tag_editor.position', { line: status.line, column: status.column })}</span>
        {status.selected > 0 && <span>{t('tag_editor.selected', { count: status.selected })}</span>}
        <span className="@max-[660px]:hidden">
          {t('tag_editor.counts', { chars: status.chars, tags: status.tags })}
        </span>
        <span
          className={errors ? 'text-danger-fg' : issues.length ? 'text-fg-2' : 'text-success-fg'}
        >
          {issues.length === 0
            ? t('tag_editor.no_issues')
            : t('tag_editor.issues', { count: issues.length })}
        </span>
        <span className="flex-1" />
        <span className={cn(over && 'text-danger-fg')}>
          {t('tag_editor.estimate', { seconds: Math.round(status.seconds), limit: SPEECH_LIMIT })}
        </span>
        <span className="h-1 w-20 shrink-0 overflow-hidden rounded-[2px] bg-border @max-[600px]:hidden">
          <span
            className={cn('block h-1 rounded-[2px]', over ? 'bg-danger-fg' : 'bg-accent')}
            style={{ width: `${Math.min(100, (status.seconds / SPEECH_LIMIT) * 100)}%` }}
          />
        </span>
        <span
          role="group"
          aria-label={t('tag_editor.view')}
          className="flex rounded-[7px] bg-fill-strong p-0.5 font-sans"
        >
          {(['tags', 'raw'] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={mode === item}
              onClick={() => switchMode(item)}
              className={cn(
                'h-[22px] rounded-[5px] border-0 px-2 text-[11px] font-bold text-fg',
                mode === item ? 'bg-surface shadow-knob' : 'bg-transparent',
              )}
            >
              {t(`tag_editor.view_${item}`)}
            </button>
          ))}
        </span>
      </div>

      {footer}

      <ChipCard target={card} language={language} onClose={closeCard} onReplace={replaceCard} />
    </div>
  )
}
