import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open, save } from '@tauri-apps/plugin-dialog'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { isTauri, writeErrorLog } from './tauri'

export interface FileFilter {
  name: string
  /** Without the dot, e.g. `wav`. */
  extensions: string[]
}

/**
 * Outside the desktop shell the mock build answers the dialogs with fixed paths, so the flows
 * behind them can be exercised; a plain browser has no paths to give.
 */
function isMock(): boolean {
  return import.meta.env.MODE === 'mock'
}

export const MOCK_FOLDER = 'C:\\Mock\\Folder'

function mockFile(filters: FileFilter[] | undefined, name: string): string {
  return `C:\\Mock\\${name}.${filters?.[0]?.extensions[0] ?? 'wav'}`
}

/** The chosen paths, or `null` when the dialog is cancelled. */
export async function pickFiles(
  options: { multiple?: boolean; filters?: FileFilter[] } = {},
): Promise<string[] | null> {
  const { multiple = false, filters } = options
  if (!isTauri()) {
    if (!isMock()) return null
    const first = mockFile(filters, 'sample_01')
    return multiple ? [first, mockFile(filters, 'sample_02')] : [first]
  }
  const chosen = await open({ multiple, filters })
  if (chosen === null) return null
  return Array.isArray(chosen) ? chosen : [chosen]
}

export async function pickFolder(): Promise<string | null> {
  if (!isTauri()) return isMock() ? MOCK_FOLDER : null
  return open({ directory: true })
}

export async function pickSaveFile(
  options: { defaultPath?: string; filters?: FileFilter[] } = {},
): Promise<string | null> {
  if (!isTauri()) return isMock() ? mockFile(options.filters, 'export') : null
  return save(options)
}

/** Shows the file in the system's file manager. */
export async function revealPath(path: string): Promise<void> {
  if (!isTauri()) {
    console.info('reveal', path)
    return
  }
  await revealItemInDir(path)
}

/**
 * Calls `handler` with the paths of files dropped on the window, until the returned function is
 * called. The window reports drops itself, so the page's `drop` events do not fire in the app.
 */
export function onFileDrop(handler: (paths: string[]) => void): () => void {
  if (!isTauri()) return () => {}
  let stopped = false
  let unlisten: (() => void) | undefined
  getCurrentWebview()
    .onDragDropEvent(({ payload }) => {
      if (!stopped && payload.type === 'drop' && payload.paths.length > 0) handler(payload.paths)
    })
    .then((stop) => {
      if (stopped) stop()
      else unlisten = stop
    })
    .catch((error: unknown) => writeErrorLog(`File drop is unavailable: ${String(error)}`))
  return () => {
    stopped = true
    unlisten?.()
  }
}
