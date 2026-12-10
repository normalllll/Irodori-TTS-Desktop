import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import type { EditorState, Extension, TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { PHRASE_SEPARATOR, phraseLabel, type Phrase } from './dictionary'
import { tagEditorConfig } from './extension'
import { rememberPhrases } from './recent'
import { searchPhrases } from './search'
import { chipInfo } from './tags'

const LIMIT = 40

/** A [ on this line with no ] after it, up to the cursor. */
const OPEN_BRACKET = /\[[^[\]\n]*$/

export interface BracketContext {
  /** Where the typed query starts; completion replaces from here to the cursor. */
  from: number
  query: string
  /** The query follows a comma inside the bracket. */
  afterSeparator: boolean
  /** The bracket already has its ] after the cursor. */
  closed: boolean
}

export function bracketContext(state: EditorState, pos: number): BracketContext | null {
  const line = state.doc.lineAt(pos)
  const before = line.text.slice(0, pos - line.from)
  const match = OPEN_BRACKET.exec(before)
  if (!match) return null
  const content = match[0].slice(1)
  let start = 0
  for (const separator of content.matchAll(new RegExp(PHRASE_SEPARATOR, 'g'))) {
    start = separator.index + 1
  }
  const tail = content.slice(start)
  const query = tail.trimStart()
  const after = line.text.slice(pos - line.from)
  return {
    from: pos - query.length,
    query,
    afterSeparator: start > 0,
    closed: /^[^[\]\n]*\]/.test(after),
  }
}

/**
 * Inserts a chosen phrase. Right after a fresh [ it writes the whole tag [phrase] and puts the
 * cursor after it; inside a bracket that has more phrases or its ] already, only the phrase.
 */
export function completePhrase(
  state: EditorState,
  phrase: string,
  context: BracketContext,
  to: number,
): TransactionSpec {
  if (context.afterSeparator || context.closed) {
    const previous = state.sliceDoc(context.from - 1, context.from)
    // An ASCII comma is followed by a space; the full-width ones carry their own spacing.
    const insert = context.afterSeparator && previous === ',' ? ` ${phrase}` : phrase
    return {
      changes: { from: context.from, to, insert },
      selection: { anchor: context.from + insert.length },
      userEvent: 'input.complete',
    }
  }
  const insert = `[${phrase}]`
  const from = context.from - 1
  return {
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    userEvent: 'input.complete',
  }
}

interface PhraseCompletion extends Completion {
  phrase: Phrase
}

function source(context: CompletionContext): CompletionResult | null {
  const bracket = bracketContext(context.state, context.pos)
  if (!bracket) return null
  const config = context.state.facet(tagEditorConfig)
  const options: PhraseCompletion[] = searchPhrases(
    bracket.query,
    { limit: LIMIT },
    config.dictionary,
  ).map((phrase, index) => ({
    label: phrase.en,
    detail: phrase.common ? config.commonMark : undefined,
    boost: LIMIT - index,
    phrase,
    apply: (view: EditorView, _completion: Completion, _from: number, to: number) => {
      view.dispatch(completePhrase(view.state, phrase.en, bracket, to))
      rememberPhrases([phrase.en])
    },
  }))
  return { from: bracket.from, options, filter: false }
}

function renderChip(completion: Completion, state: EditorState): Node {
  const { phrase } = completion as PhraseCompletion
  const config = state.facet(tagEditorConfig)
  const info = chipInfo(phrase.en, config.language, config.dictionary)
  const chip = document.createElement('span')
  chip.className = `cm-tag-chip cm-tag-${info.category}`
  if (info.category !== 'pause') chip.append(document.createElement('i'))
  chip.append(phraseLabel(phrase, config.language))
  return chip
}

export function tagCompletion(): Extension {
  return autocompletion({
    override: [source],
    icons: false,
    defaultKeymap: true,
    closeOnBlur: true,
    tooltipClass: () => 'cm-tag-completion',
    addToOptions: [{ render: renderChip, position: 10 }],
  })
}
