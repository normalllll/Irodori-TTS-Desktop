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

const BUTTON =
  'flex h-8 w-[46px] cursor-default items-center justify-center border-0 bg-transparent p-0 ' +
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
        className={cn(BUTTON, 'hover:bg-border')}
        aria-label={t('app_shell.window_minimize')}
        onClick={() => void getCurrentWindow().minimize().catch(report)}
      >
        <Subtract16Regular aria-hidden />
      </button>
      <button
        type="button"
        onMouseDown={keepFocus}
        className={cn(BUTTON, 'hover:bg-border')}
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
 * it frames the page. Everything but the window buttons moves the window. It lies above the
 * dialog backdrop, so the window can be moved and closed while a dialog is open. A plain browser
 * has no window to control.
 */
export function TitleBar() {
  return (
    <div data-tauri-drag-region className="relative z-50 flex h-8 shrink-0 items-center bg-surface">
      <div
        data-tauri-drag-region="deep"
        className="flex h-full flex-1 items-center gap-2 pl-[33px]"
      >
        {/* Centred over the navigation rail; the name beside it is what is read out. */}
        <span aria-hidden className="flex">
          <Logo size={18} />
        </span>
        <span className="font-display text-[12.5px] font-semibold text-fg-3">
          Irodori TTS Desktop
        </span>
      </div>
      {isTauri() && <WindowControls />}
    </div>
  )
}
