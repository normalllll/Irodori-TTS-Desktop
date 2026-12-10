import { history, undo } from '@codemirror/commands'
import {
  cursorCharLeft,
  cursorCharRight,
  deleteCharBackward,
  deleteCharForward,
} from '@codemirror/commands'
import { EditorSelection, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'bun:test'
import { bracketContext, completePhrase } from './completion'
import {
  displayColumn,
  insertAtCursor,
  issuesField,
  setViewMode,
  tagExtensions,
  wrapSelection,
} from './extension'

let view: EditorView | undefined

afterEach(() => {
  view?.destroy()
  view = undefined
})

function open(doc: string, cursor: number) {
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: { anchor: cursor },
      extensions: [history(), tagExtensions()],
    }),
    parent: document.body,
  })
  return view
}

const CHIP = '[gentle, reassuring]'

describe('tags are atomic in the tag view', () => {
  it('moves the cursor over a chip in one step', () => {
    const editor = open(`あ${CHIP}い`, 1)
    cursorCharRight(editor)
    expect(editor.state.selection.main.head).toBe(1 + CHIP.length)
    cursorCharLeft(editor)
    expect(editor.state.selection.main.head).toBe(1)
  })

  it('moves over a scope opener and closer', () => {
    const editor = open('<slow>あ</slow>', 0)
    cursorCharRight(editor)
    expect(editor.state.selection.main.head).toBe(6)
    cursorCharRight(editor)
    cursorCharRight(editor)
    expect(editor.state.selection.main.head).toBe(14)
  })

  it('removes a whole chip with Backspace and Delete, and undo restores it', () => {
    const editor = open(`あ${CHIP}い`, 1 + CHIP.length)
    deleteCharBackward(editor)
    expect(editor.state.doc.toString()).toBe('あい')
    undo(editor)
    expect(editor.state.doc.toString()).toBe(`あ${CHIP}い`)
    editor.dispatch({ selection: { anchor: 1 } })
    deleteCharForward(editor)
    expect(editor.state.doc.toString()).toBe('あい')
  })

  it('lets the raw view edit inside a tag', () => {
    const editor = open(`あ${CHIP}`, 1)
    editor.dispatch({ effects: setViewMode.of('raw') })
    cursorCharRight(editor)
    expect(editor.state.selection.main.head).toBe(2)
    editor.dispatch({ selection: { anchor: 1 + CHIP.length } })
    deleteCharBackward(editor)
    expect(editor.state.doc.toString()).toBe('あ[gentle, reassuring')
  })

  it('draws chips, scope labels and bands', () => {
    const editor = open(`${CHIP}あ<slow>いう</slow>[pause][creaky door]`, 0)
    const chips = [...editor.contentDOM.querySelectorAll('.cm-tag-chip')]
    expect(chips.map((chip) => chip.textContent)).toEqual(['温和 · 安抚', '停顿', 'creaky door'])
    expect(chips.map((chip) => chip.className.split(' ')[1])).toEqual([
      'cm-tag-tone',
      'cm-tag-pause',
      'cm-tag-raw',
    ])
    expect(editor.contentDOM.querySelector('.cm-scope-label')?.textContent).toBe('放慢')
    expect(editor.contentDOM.querySelector('.cm-scope-band')?.textContent).toBe('いう')
    expect(editor.contentDOM.querySelectorAll('.cm-scope-close')).toHaveLength(1)
  })

  it('shows the raw text in the raw view', () => {
    const editor = open(`${CHIP}あ`, 0)
    editor.dispatch({ effects: setViewMode.of('raw') })
    expect(editor.contentDOM.querySelector('.cm-tag-chip')).toBeNull()
    expect(editor.contentDOM.querySelector('.cm-raw-tone')?.textContent).toBe(CHIP)
  })
})

describe('checking', () => {
  it('finds issues when the editor opens and follows edits until the next check', () => {
    const editor = open('あ<slow>いう', 0)
    expect(editor.state.field(issuesField).issues.map((issue) => issue.code)).toEqual([
      'unclosed_scope',
    ])
    editor.dispatch({ changes: { from: 0, insert: 'ええ' } })
    expect(editor.state.field(issuesField).issues[0]?.start).toBe(3)
  })
})

describe('commands', () => {
  it('wraps the selection in a scope and keeps the text selected', () => {
    const state = EditorState.create({
      doc: 'ほら、ちゃんとこっち見て',
      selection: EditorSelection.single(3, 7),
      extensions: tagExtensions(),
    })
    const spec = wrapSelection(state, 'slow')
    expect(spec).not.toBeNull()
    const next = state.update(spec!).state
    expect(next.doc.toString()).toBe('ほら、<slow>ちゃんと</slow>こっち見て')
    expect(next.sliceDoc(next.selection.main.from, next.selection.main.to)).toBe('ちゃんと')
  })

  it('does not wrap an empty selection', () => {
    const state = EditorState.create({ doc: 'あい', selection: { anchor: 1 } })
    expect(wrapSelection(state, 'slow')).toBeNull()
  })

  it('inserts a tag before the selection', () => {
    const state = EditorState.create({ doc: 'あい', selection: EditorSelection.single(1, 2) })
    const next = state.update(insertAtCursor(state, '[sigh]')).state
    expect(next.doc.toString()).toBe('あ[sigh]い')
    expect(next.selection.main.head).toBe(7)
  })

  it('counts a tag as one column in the tag view', () => {
    const state = EditorState.create({ doc: `${CHIP}ほら`, extensions: tagExtensions() })
    expect(displayColumn(state, CHIP.length + 2)).toBe(4)
    const raw = state.update({ effects: setViewMode.of('raw') }).state
    expect(displayColumn(raw, CHIP.length + 2)).toBe(CHIP.length + 3)
  })
})

describe('completion', () => {
  const complete = (doc: string, phrase = 'calm') => {
    const pos = doc.indexOf('|')
    const text = doc.replace('|', '')
    const state = EditorState.create({ doc: text, selection: { anchor: pos } })
    const context = bracketContext(state, pos)
    expect(context).not.toBeNull()
    const next = state.update(completePhrase(state, phrase, context!, pos)).state
    const head = next.selection.main.head
    return next.doc.slice(0, head) + '|' + next.doc.slice(head)
  }

  it('writes a whole tag after a fresh bracket', () => {
    expect(complete('あ[ca|い')).toBe('あ[calm]|い')
    expect(complete('あ[|')).toBe('あ[calm]|')
  })

  it('inserts just the phrase after a comma inside a bracket', () => {
    expect(complete('[gentle, ca|')).toBe('[gentle, calm|')
    expect(complete('[gentle,|]')).toBe('[gentle, calm|]')
    expect(complete('[gentle，|]')).toBe('[gentle，calm|]')
  })

  it('inserts just the phrase inside a closed bracket', () => {
    expect(complete('[ca|]')).toBe('[calm|]')
  })

  it('finds no bracket outside one', () => {
    const state = EditorState.create({ doc: '[calm]あ', selection: { anchor: 7 } })
    expect(bracketContext(state, 7)).toBeNull()
  })
})
