import {
  Dismiss16Regular,
  Maximize16Regular,
  SquareMultiple16Regular,
  Subtract16Regular,
} from '@fluentui/react-icons'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/components/ui/cn'
import { isTauri, writeErrorLog } from '@/platform/tauri'
import { Logo } from './Logo'
import { StatusButton } from './StatusButton'
import { ThemeToggle } from './ThemeToggle'

const BUTTON =
  'flex h-full w-12 cursor-default items-center justify-center border-0 bg-transparent p-0 ' +
  'text-base text-muted focus-visible:-outline-offset-2'

const report = (error: unknown) => writeErrorLog(`Window control failed: ${String(error)}`)

function WindowControls() {
  const { t } = useTranslation()
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    const appWindow = getCurrentWindow()
    const read = () => void appWindow.isMaximized().then(setMaximized).catch(report)
    read()
    const listening = appWindow.onResized(read)
    listening.catch(report)
    return () => {
      void listening.then((unlisten) => unlisten())
    }
  }, [])

  const MaximizeIcon = maximized ? SquareMultiple16Regular : Maximize16Regular
  // The window buttons do not take the focus from a click, like the system's own.
  const keepFocus = (event: MouseEvent) => event.preventDefault()

  return (
    <>
      <button
        type="button"
        onMouseDown={keepFocus}
        className={cn(BUTTON, 'hover:bg-surface')}
        aria-label={t('app_shell.window_minimize')}
        onClick={() => void getCurrentWindow().minimize().catch(report)}
      >
        <Subtract16Regular aria-hidden />
      </button>
      <button
        type="button"
        onMouseDown={keepFocus}
        className={cn(BUTTON, 'hover:bg-surface')}
        aria-label={t(maximized ? 'app_shell.window_restore' : 'app_shell.window_maximize')}
        onClick={() => void getCurrentWindow().toggleMaximize().catch(report)}
      >
        <MaximizeIcon aria-hidden />
      </button>
      <button
        type="button"
        onMouseDown={keepFocus}
        className={cn(BUTTON, 'hover:bg-[#e81123] hover:text-white')}
        aria-label={t('app_shell.window_close')}
        onClick={() => void getCurrentWindow().close().catch(report)}
      >
        <Dismiss16Regular aria-hidden />
      </button>
    </>
  )
}

/**
 * Stands in for the system title bar, across the whole window: with the navigation rail below it
 * it frames the page. Everything but its buttons moves the window. It lies above the dialog
 * backdrop, so the window can be moved and closed while a dialog is open. A plain browser has no
 * window to control.
 */
export function TitleBar() {
  return (
    <div
      data-tauri-drag-region
      className="relative z-50 flex h-[52px] shrink-0 items-center bg-app"
    >
      <div
        data-tauri-drag-region="deep"
        className="flex h-full min-w-0 shrink-0 items-center gap-2.5 pl-5"
      >
        <span aria-hidden className="flex">
          <Logo size={22} />
        </span>
        <span className="font-display text-sm font-extrabold whitespace-nowrap text-fg">
          Irodori TTS Desktop
        </span>
      </div>
      <div
        data-tauri-drag-region
        className="flex h-full min-w-0 flex-1 items-center justify-end gap-3.5 pl-6"
      >
        <StatusButton />
        {/* Last in the row, so that a status of another width never moves it. */}
        <ThemeToggle />
      </div>
      <div className="ml-2 flex h-full shrink-0">{isTauri() && <WindowControls />}</div>
      {!isTauri() && <span className="w-5 shrink-0" />}
    </div>
  )
}
