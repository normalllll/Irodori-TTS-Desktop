import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/components/ui/cn'
import { ChipCard, type ChipCardTarget } from './ChipCard'
import { hasErrors, type Issue } from './checker'
import { tagCompletion } from './completion'
import { dictionary, uiLanguage, type Phrase, type UiLanguage } from './dictionary'
import {
  issuesField,
  setActiveTag,
  tagEditorConfig,
  tagExtensions,
  type TagClick,
} from './extension'
import { issueText } from './messages'
import { rememberPhrases } from './recent'
import './tagEditor.css'
import './compactTagEditor.css'

export interface CompactTagEditorProps {
  value: string
  onChange: (value: string) => void
  onIssuesChange?: (issues: Issue[], hasErrors: boolean) => void
  'aria-label': string
  /** Lines shown before the editor scrolls. */
  maxLines?: number
  className?: string
}

/**
 * A few lines of tagged text, for a field inside a form: the same chips, completion and checks
 * as the generate page's editor, without its gutter, toolbar and status bar. The first problem
 * is written under the text.
 */
export function CompactTagEditor({
  value,
  onChange,
  onIssuesChange,
  maxLines = 4,
  className,
  ...props
}: CompactTagEditorProps) {
  const { t, i18n } = useTranslation()
  const language = uiLanguage(i18n.language)
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const config = useRef(new Compartment())
  const [issues, setIssues] = useState<Issue[]>([])
  const [card, setCard] = useState<(ChipCardTarget & { from: number; to: number }) | null>(null)
  const label = props['aria-label']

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
      onTagClick: (click: TagClick) => {
        const view = viewRef.current
        if (!view) return
        view.dispatch({ effects: setActiveTag.of(click.from) })
        setCard({ raw: view.state.sliceDoc(click.from, click.to), anchor: click.element, ...click })
      },
    }),
    EditorView.editorAttributes.of({
      style: `--tag-completion-hint: ${JSON.stringify(t('tag_editor.completion_hint'))}`,
    }),
    EditorView.contentAttributes.of({ 'aria-label': label }),
  ]

  useEffect(() => {
    if (!host.current) return
    const report = (state: EditorState) => {
      const found = state.field(issuesField).issues
      setIssues(found)
      latest.current.onIssuesChange?.(found, hasErrors(found))
    }
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          config.current.of(configExtension(language)),
          tagExtensions(),
          tagCompletion(),
          EditorView.editorAttributes.of({ class: 'tag-editor-compact' }),
          EditorView.contentAttributes.of({ lang: 'ja', spellcheck: 'false' }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) latest.current.onChange(update.state.doc.toString())
            if (update.startState.field(issuesField) !== update.state.field(issuesField)) {
              report(update.state)
            }
          }),
        ],
      }),
    })
    viewRef.current = view
    report(view.state)
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // The editor is created once; later values arrive through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: config.current.reconfigure(configExtension(language)) })
    // `t` changes with the language; the label with the field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, t, label])

  // Another recording's text replaces the whole document; it is not an edit to undo into.
  useEffect(() => {
    const view = viewRef.current
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        selection: { anchor: Math.min(view.state.selection.main.head, value.length) },
        userEvent: 'input.replace',
      })
    }
  }, [value])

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

  const first = issues[0]
  const message = first ? issueText(first, value, t, language).message : null

  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <div
        ref={host}
        className="flex min-h-[48px] flex-col overflow-hidden rounded-[12px] bg-field py-[5px] pr-1 pl-3 focus-within:shadow-[inset_0_0_0_1.5px_var(--accent)]"
        style={{ maxHeight: `${maxLines * 29 + 10}px` }}
      />
      {message && first && (
        <p
          className={cn(
            'm-0 text-xs break-words',
            first.severity === 'error' ? 'font-bold text-danger-text' : 'text-fg-4',
          )}
        >
          {issues.length > 1
            ? t('page_models.issues_more', { message, count: issues.length - 1 })
            : message}
        </p>
      )}
      <ChipCard target={card} language={language} onClose={closeCard} onReplace={replaceCard} />
    </div>
  )
}
