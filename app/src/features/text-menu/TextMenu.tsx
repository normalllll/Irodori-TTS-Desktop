import { selectAll } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuItem, MenuSeparator, PointMenu } from '@/components/ui/menu'

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLElement

interface Target {
  /** The field that was clicked; null for selected text that cannot be edited. */
  field: Field | null
  selected: boolean
  writable: boolean
  empty: boolean
}

const FIELDS =
  'textarea, input:not([type]), input[type=text], input[type=search], input[type=number], ' +
  '[contenteditable=true]'

/** The text a right click on `element` is about, if any. */
function textAt(element: Element): Target | null {
  const selection = document.getSelection()
  const field = element.closest<Field>(FIELDS)
  if (!field) {
    const selected =
      !!selection && selection.toString() !== '' && selection.containsNode(element, true)
    return selected ? { field: null, selected, writable: false, empty: false } : null
  }
  const editor = EditorView.findFromDOM(field)
  if (editor) {
    const { state } = editor
    return {
      field,
      selected: !state.selection.main.empty,
      writable: !state.readOnly,
      empty: state.doc.length === 0,
    }
  }
  const input = field as HTMLInputElement | HTMLTextAreaElement
  if (input.disabled) return null
  return {
    field,
    // Also right for a number field, which does not tell its selection.
    selected: selection?.toString() !== '',
    writable: !input.readOnly,
    empty: input.value === '',
  }
}

function focusField(field: Field) {
  const editor = EditorView.findFromDOM(field)
  if (editor) editor.focus()
  else field.focus({ preventScroll: true })
}

/** Pastes as Ctrl+V does: first the field's own handling, then the browser's, which can be
 * undone and tells React. */
async function paste(field: Field) {
  const text = await navigator.clipboard.readText()
  if (!text) return
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', text)
  const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
  if (field.dispatchEvent(event)) document.execCommand('insertText', false, text)
}

function selectEverything(field: Field) {
  const editor = EditorView.findFromDOM(field)
  if (editor) selectAll(editor)
  else document.execCommand('selectAll')
}

/**
 * The menu of every text field, and of selected text elsewhere. One for the whole window: it
 * opens itself at a right click on such text.
 *
 * The field goes on as if it had the keyboard while the menu has it, as with a system menu: a
 * field that saves or closes when it is left, or the popover it is in, does not notice the menu.
 */
export function TextMenu() {
  const { t } = useTranslation()
  const popup = useRef<HTMLDivElement>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const [point, setPoint] = useState({ x: 0, y: 0 })
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      const next = event.target instanceof Element ? textAt(event.target) : null
      if (!next) return
      setTarget(next)
      setPoint({ x: event.clientX, y: event.clientY })
      setOpen(true)
    }
    const onFocusMove = (event: FocusEvent) => {
      const menu = popup.current
      if (menu?.contains(event.relatedTarget as Node) && !menu.contains(event.target as Node)) {
        event.stopImmediatePropagation()
      }
    }
    const moves = ['focusin', 'focusout', 'focus', 'blur'] as const
    window.addEventListener('contextmenu', onContextMenu, { capture: true })
    for (const type of moves) window.addEventListener(type, onFocusMove, { capture: true })
    return () => {
      window.removeEventListener('contextmenu', onContextMenu, { capture: true })
      for (const type of moves) window.removeEventListener(type, onFocusMove, { capture: true })
    }
  }, [])

  const field = target?.field ?? null

  // Esc closes the menu alone, not the dialog behind it.
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      setOpen(false)
      if (field) focusField(field)
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [open, field])

  // The field has the keyboard back before a press elsewhere takes it, so it knows it is left.
  const changeOpen = (next: boolean) => {
    setOpen(next)
    if (!next && field) focusField(field)
  }
  const run = (action: () => unknown) => () => {
    if (field) focusField(field)
    void action()
  }

  return (
    <PointMenu
      point={point}
      open={open}
      onOpenChange={changeOpen}
      returnFocus={!field}
      popupRef={popup}
    >
      {field && (
        <MenuItem
          disabled={!target?.selected || !target.writable}
          onClick={run(() => document.execCommand('cut'))}
        >
          {t('ui.cut')}
        </MenuItem>
      )}
      <MenuItem disabled={!target?.selected} onClick={run(() => document.execCommand('copy'))}>
        {t('ui.copy')}
      </MenuItem>
      {field && (
        <>
          <MenuItem disabled={!target?.writable} onClick={run(() => paste(field))}>
            {t('ui.paste')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem disabled={target?.empty} onClick={run(() => selectEverything(field))}>
            {t('ui.select_all')}
          </MenuItem>
        </>
      )}
    </PointMenu>
  )
}
