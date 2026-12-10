import { Outlet } from '@tanstack/react-router'
import { ConfirmHost } from '@/components/ui/confirm'
import { ToastStack } from '@/components/ui/toast-stack'
import { BackendBanner } from './BackendBanner'
import { ExitDialog } from './ExitDialog'
import { NavRail } from './NavRail'
import { StatusBar } from './StatusBar'
import { TitleBar } from './TitleBar'
import { useBackendLanguage } from './useBackendLanguage'
import { useTaskFailureToasts } from './useTaskFailureToasts'
import { useTaskSync } from './useTaskSync'

export function AppShell() {
  useTaskFailureToasts()
  useTaskSync()
  useBackendLanguage()
  return (
    <div className="flex h-full overflow-hidden bg-app">
      <NavRail />
      <div className="flex min-w-0 flex-1 flex-col">
        <TitleBar />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 pt-1 pr-4 pb-2.5 pl-6">
          <BackendBanner />
          <main className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
            <Outlet />
          </main>
        </div>
        <StatusBar />
      </div>
      <ToastStack />
      <ConfirmHost />
      <ExitDialog />
    </div>
  )
}
