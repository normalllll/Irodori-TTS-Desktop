import {
  EditorSelection,
  EditorState,
  Facet,
  StateEffect,
  StateField,
  type Extension,
  type Range,
  type RangeSet,
  type TransactionSpec,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { checkText, type Issue, type Severity } from './checker'
import {
  dictionary as defaultDictionary,
  scopeLabel,
  type TagDictionary,
  type UiLanguage,
} from './dictionary'
import { chipInfo, scanTags, type ChipCategory, type TagToken } from './tags'

export type ViewMode = 'tags' | 'raw'

export interface TagClick {
  from: number
  to: number
  element: HTMLElement
}

export interface TagEditorConfig {
  language: UiLanguage
  dictionary: TagDictionary
  /** The badge after a scope that is never closed. */
  missingEnd: string
  /** Marks a common phrase in the completion list. */
  commonMark: string
  onTagClick?: (click: TagClick) => void
}

const DEFAULT_CONFIG: TagEditorConfig = {
  language: 'zh',
  dictionary: defaultDictionary,
  missingEnd: '',
  commonMark: '',
}

export const tagEditorConfig = Facet.define<TagEditorConfig, TagEditorConfig>({
  combine: (values) => values[0] ?? DEFAULT_CONFIG,
})

export const setViewMode = StateEffect.define<ViewMode>()

export const viewModeField = StateField.define<ViewMode>({
  create: () => 'tags',
  update(mode, transaction) {
    for (const effect of transaction.effects) if (effect.is(setViewMode)) mode = effect.value
    return mode
  },
})

/** The tag whose card is open, by its start, so its chip shows a ring. */
export const setActiveTag = StateEffect.define<number | null>()

const activeTagField = StateField.define<number | null>({
  create: () => null,
  update(from, transaction) {
    for (const effect of transaction.effects) if (effect.is(setActiveTag)) return effect.value
    return from === null ? null : transaction.changes.mapPos(from, 1)
  },
})

export interface IssueState {
  issues: Issue[]
  /** Errors that the last check found and the one before did not; they wobble once. */
  fresh: ReadonlySet<Issue>
}

export const setIssues = StateEffect.define<Issue[]>()

function mapIssue(
  issue: Issue,
  transaction: { changes: { mapPos(pos: number, assoc?: number): number } },
): Issue {
  const map = (pos: number, assoc: number) => transaction.changes.mapPos(pos, assoc)
  return {
    ...issue,
    start: map(issue.start, 1),
    end: map(issue.end, -1),
    fix: issue.fix && { ...issue.fix, start: map(issue.fix.start, 1), end: map(issue.fix.end, -1) },
  }
}

const sameIssue = (a: Issue, b: Issue) =>
  a.code === b.code && a.start === b.start && a.end === b.end

export const issuesField = StateField.define<IssueState>({
  create: (state) => ({
    issues: checkText(state.doc.toString(), state.facet(tagEditorConfig).dictionary),
    fresh: new Set(),
  }),
  update(value, transaction) {
    if (transaction.docChanged) {
      // Until the next check, the found issues follow the text; one whose text went is dropped.
      const issues = value.issues
        .map((issue) => mapIssue(issue, transaction))
        .filter((issue) => issue.start < issue.end)
      value = { issues, fresh: new Set() }
    }
    for (const effect of transaction.effects) {
      if (!effect.is(setIssues)) continue
      const previous = value.issues
      const fresh = effect.value.filter(
        (issue) => issue.severity === 'error' && !previous.some((old) => sameIssue(old, issue)),
      )
      value = { issues: effect.value, fresh: new Set(fresh) }
    }
    return value
  },
})

/** Runs the checker a moment after the text stops changing, and not during IME composition. */
const CHECK_DELAY = 300

const checkerPlugin = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | undefined

    constructor(private readonly view: EditorView) {}

    update(update: ViewUpdate) {
      if (update.docChanged) this.schedule()
    }

    schedule() {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.run(), CHECK_DELAY)
    }

    run() {
      if (this.view.composing) return this.schedule()
      const { state } = this.view
      const issues = checkText(state.doc.toString(), state.facet(tagEditorConfig).dictionary)
      this.view.dispatch({ effects: setIssues.of(issues) })
    }

    destroy() {
      clearTimeout(this.timer)
    }
  },
)

const SEVERITY_RANK: Record<Severity, number> = { info: 1, warning: 2, error: 3 }

interface Flag {
  severity: Severity | null
  wobble: boolean
  active: boolean
}

function flagClasses({ severity, wobble, active }: Flag): string {
  return [severity && `cm-tag-${severity}`, wobble && 'cm-wobble', active && 'cm-tag-active']
    .filter(Boolean)
    .join(' ')
}

const sameFlag = (a: Flag, b: Flag) =>
  a.severity === b.severity && a.wobble === b.wobble && a.active === b.active

abstract class TagWidget extends WidgetType {
  constructor(readonly flag: Flag) {
    super()
  }

  /** The tag keeps the editor's selection; a click on it reports the tag instead. */
  protected listen(dom: HTMLElement, view: EditorView) {
    dom.addEventListener('mousedown', (event) => event.preventDefault())
    dom.addEventListener('click', () => {
      const from = view.posAtDOM(dom)
      const token = tagAt(view.state, from)
      if (token)
        view.state.facet(tagEditorConfig).onTagClick?.({ from, to: token.to, element: dom })
    })
  }
}

class ChipWidget extends TagWidget {
  constructor(
    readonly category: ChipCategory,
    readonly label: string,
    readonly raw: string,
    flag: Flag,
  ) {
    super(flag)
  }

  eq(other: ChipWidget) {
    return (
      other.category === this.category &&
      other.label === this.label &&
      other.raw === this.raw &&
      sameFlag(other.flag, this.flag)
    )
  }

  private className() {
    return `cm-tag-chip cm-tag-${this.category} ${flagClasses(this.flag)}`
  }

  /** A chip that only gains or loses a mark keeps its element, which an open card points at. */
  updateDOM(dom: HTMLElement) {
    if (dom.dataset.tag !== this.raw || dom.dataset.label !== this.label) return false
    dom.className = this.className()
    return true
  }

  toDOM(view: EditorView) {
    const dom = document.createElement('span')
    dom.className = this.className()
    dom.dataset.tag = this.raw
    dom.dataset.label = this.label
    dom.title = this.raw
    if (this.category === 'tone' || this.category === 'sound') {
      dom.append(document.createElement('i'))
    }
    dom.append(this.label)
    this.listen(dom, view)
    return dom
  }
}

class ScopeOpenWidget extends TagWidget {
  constructor(
    readonly label: string,
    readonly closed: boolean,
    flag: Flag,
  ) {
    super(flag)
  }

  eq(other: ScopeOpenWidget) {
    return (
      other.label === this.label && other.closed === this.closed && sameFlag(other.flag, this.flag)
    )
  }

  toDOM() {
    const dom = document.createElement('span')
    dom.className = `cm-scope-open ${this.closed ? '' : 'cm-scope-unclosed'} ${flagClasses(this.flag)}`
    const label = document.createElement('span')
    label.className = 'cm-scope-label'
    label.textContent = this.label
    dom.append(label)
    return dom
  }
}

class ScopeCloseWidget extends TagWidget {
  constructor(
    readonly paired: boolean,
    flag: Flag,
  ) {
    super(flag)
  }

  eq(other: ScopeCloseWidget) {
    return other.paired === this.paired && sameFlag(other.flag, this.flag)
  }

  toDOM() {
    const dom = document.createElement('span')
    dom.className = `cm-scope-close ${this.paired ? '' : 'cm-scope-unpaired'} ${flagClasses(this.flag)}`
    dom.append(document.createElement('span'))
    return dom
  }
}

class MissingEndWidget extends WidgetType {
  constructor(readonly text: string) {
    super()
  }

  eq(other: MissingEndWidget) {
    return other.text === this.text
  }

  toDOM() {
    const dom = document.createElement('span')
    dom.className = 'cm-scope-missing-end'
    dom.textContent = this.text
    return dom
  }
}

interface TagDecorations {
  decorations: DecorationSet
  /** The tags the cursor skips and Backspace removes whole. Empty in the raw view. */
  atomic: RangeSet<Decoration>
}

const issueMark = (issue: Issue, wobble: boolean) =>
  Decoration.mark({ class: `cm-issue cm-issue-${issue.severity}${wobble ? ' cm-wobble' : ''}` })

const BAND = Decoration.mark({ class: 'cm-scope-band' })
const OPEN_BAND = Decoration.mark({ class: 'cm-scope-band cm-scope-band-unclosed' })

function buildDecorations(state: EditorState): TagDecorations {
  const doc = state.doc
  const text = doc.toString()
  const mode = state.field(viewModeField)
  const { issues, fresh } = state.field(issuesField)
  const config = state.facet(tagEditorConfig)
  const active = state.field(activeTagField)
  const tokens = scanTags(text)
  const ranges: Range<Decoration>[] = []
  const atomic: Range<Decoration>[] = []

  const flags = new Map<TagToken, Flag>()
  for (const issue of issues) {
    const token =
      mode === 'tags'
        ? tokens.find((tag) => issue.start < tag.to && issue.end > tag.from)
        : undefined
    if (!token) {
      ranges.push(issueMark(issue, fresh.has(issue)).range(issue.start, issue.end))
      continue
    }
    const flag = flags.get(token) ?? { severity: null, wobble: false, active: false }
    if (!flag.severity || SEVERITY_RANK[issue.severity] > SEVERITY_RANK[flag.severity]) {
      flag.severity = issue.severity
    }
    flag.wobble ||= fresh.has(issue)
    flags.set(token, flag)
  }

  for (const token of tokens) {
    if (mode === 'raw') {
      const category =
        token.kind === 'bracket'
          ? chipInfo(token.content, 'en', config.dictionary).category
          : 'scope'
      ranges.push(Decoration.mark({ class: `cm-raw-${category}` }).range(token.from, token.to))
      continue
    }
    const flag = {
      ...(flags.get(token) ?? { severity: null, wobble: false }),
      active: token.from === active,
    }
    let widget: WidgetType
    if (token.kind === 'bracket') {
      const info = chipInfo(token.content, config.language, config.dictionary)
      widget = new ChipWidget(info.category, info.label, text.slice(token.from, token.to), flag)
    } else if (token.kind === 'open') {
      const scope = config.dictionary.scope(token.scope)
      const label = scope ? scopeLabel(scope, config.language) : token.scope
      widget = new ScopeOpenWidget(label, token.close !== null, flag)
      const lineEnd = doc.lineAt(token.to).to
      const end = token.close ?? lineEnd
      if (end > token.to)
        ranges.push((token.close === null ? OPEN_BAND : BAND).range(token.to, end))
      if (token.close === null) {
        ranges.push(
          Decoration.widget({ widget: new MissingEndWidget(config.missingEnd), side: 1 }).range(
            lineEnd,
          ),
        )
      }
    } else {
      widget = new ScopeCloseWidget(token.paired, flag)
    }
    const replace = Decoration.replace({ widget })
    ranges.push(replace.range(token.from, token.to))
    atomic.push(replace.range(token.from, token.to))
  }

  return { decorations: Decoration.set(ranges, true), atomic: Decoration.set(atomic, true) }
}

const decorationsField = StateField.define<TagDecorations>({
  create: buildDecorations,
  update(value, transaction) {
    const changed =
      transaction.docChanged ||
      transaction.startState.field(viewModeField) !== transaction.state.field(viewModeField) ||
      transaction.startState.field(issuesField) !== transaction.state.field(issuesField) ||
      transaction.startState.field(activeTagField) !== transaction.state.field(activeTagField) ||
      transaction.startState.facet(tagEditorConfig) !== transaction.state.facet(tagEditorConfig)
    return changed ? buildDecorations(transaction.state) : value
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
  ],
})

/** Tags, scopes, checking and the view switch, without the editor's chrome. */
export function tagExtensions(): Extension {
  return [
    viewModeField,
    activeTagField,
    issuesField,
    decorationsField,
    checkerPlugin,
    EditorView.editorAttributes.compute([viewModeField], (state) => ({
      class: `tag-editor tag-editor-${state.field(viewModeField)}`,
    })),
  ]
}

/** The tag that starts at a position. */
export function tagAt(state: EditorState, from: number): TagToken | undefined {
  return scanTags(state.doc.toString()).find((token) => token.from === from)
}

/** Wraps every non-empty selection in a scope and keeps the wrapped text selected. */
export function wrapSelection(state: EditorState, scope: string): TransactionSpec | null {
  if (state.selection.ranges.every((range) => range.empty)) return null
  const open = `<${scope}>`
  const close = `</${scope}>`
  return {
    ...state.changeByRange((range) => {
      if (range.empty) return { range }
      return {
        changes: [
          { from: range.from, insert: open },
          { from: range.to, insert: close },
        ],
        range: EditorSelection.range(range.from + open.length, range.to + open.length),
      }
    }),
    scrollIntoView: true,
    userEvent: 'input',
  }
}

/** Puts text before the selection, so selected words stay, with the cursor after it. */
export function insertAtCursor(state: EditorState, text: string): TransactionSpec {
  const from = state.selection.main.from
  return {
    changes: { from, insert: text },
    selection: { anchor: from + text.length },
    scrollIntoView: true,
    userEvent: 'input',
  }
}

/** 1-based column, where a tag counts as one column in the tag view. */
export function displayColumn(state: EditorState, pos: number): number {
  const line = state.doc.lineAt(pos)
  const before = line.text.slice(0, pos - line.from)
  if (state.field(viewModeField, false) === 'raw') return Array.from(before).length + 1
  let column = 1
  let last = 0
  for (const token of scanTags(before)) {
    column += Array.from(before.slice(last, token.from)).length + 1
    last = token.to
  }
  return column + Array.from(before.slice(last)).length
}

export function lineAndColumn(state: EditorState, pos: number): [number, number] {
  return [state.doc.lineAt(pos).number, displayColumn(state, pos)]
}
