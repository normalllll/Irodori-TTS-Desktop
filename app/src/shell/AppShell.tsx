import { Outlet } from '@tanstack/react-router'
import { ConfirmHost } from '@/components/ui/confirm'
import { ToastStack } from '@/components/ui/toast-stack'
import { BackendBanner } from './BackendBanner'
import { ExitDialog } from './ExitDialog'
import { NavRail } from './NavRail'
import { StatusBar } from './StatusBar'
import { TitleBar } from './TitleBar'
import { useTaskFailureToasts } from './useTaskFailureToasts'
import { useTaskSync } from './useTaskSync'

export function AppShell() {
  useTaskFailureToasts()
  useTaskSync()
  return (
    // The title bar and the rail share one colour and frame the page, whose corner at the meeting
    // point is rounded.
    <div className="flex h-full flex-col overflow-hidden bg-surface">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <NavRail />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-tl-[10px] bg-app">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 pt-1 pr-4 pb-2.5 pl-6">
            <BackendBanner />
            <main className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
              <Outlet />
            </main>
          </div>
          <StatusBar />
        </div>
      </div>
      <ToastStack />
      <ConfirmHost />
      <ExitDialog />
    </div>
  )
}
