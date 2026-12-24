import { Outlet } from '@tanstack/react-router'
import { ConfirmHost } from '@/components/ui/confirm'
import { ToastStack } from '@/components/ui/toast-stack'
import { BackendBanner } from './BackendBanner'
import { ExitDialog } from './ExitDialog'
import { NavRail } from './NavRail'
import { TitleBar } from './TitleBar'
import { useBackendLanguage } from './useBackendLanguage'
import { useDataNotice } from './useDataNotice'
import { useTaskFailureToasts } from './useTaskFailureToasts'
import { useTaskSync } from './useTaskSync'

export function AppShell() {
  useTaskFailureToasts()
  useTaskSync()
  useBackendLanguage()
  useDataNotice()
  return (
    // The title bar and the rail share one colour and frame the page: one sheet whose corner at
    // their meeting point is rounded.
    <div className="flex h-full flex-col overflow-hidden bg-app">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <NavRail />
        <div className="flex min-w-0 flex-1 flex-col gap-3.5 overflow-hidden rounded-tl-[20px] bg-surface pt-[18px] pr-[18px] pb-4 pl-4">
          <BackendBanner />
          <main className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
            <Outlet />
          </main>
        </div>
      </div>
      <ToastStack />
      <ConfirmHost />
      <ExitDialog />
    </div>
  )
}
