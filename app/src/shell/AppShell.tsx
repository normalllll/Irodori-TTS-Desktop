import { Outlet } from '@tanstack/react-router'
import { ConfirmHost } from '@/components/ui/confirm'
import { ToastStack } from '@/components/ui/toast-stack'
import { BackendBanner } from './BackendBanner'
import { NavRail } from './NavRail'
import { TaskBar } from './TaskBar'
import { useTaskFailureToasts } from './useTaskFailureToasts'

export function AppShell() {
  useTaskFailureToasts()
  return (
    <div className="flex h-full overflow-hidden bg-app">
      <NavRail />
      <div className="flex min-w-0 flex-1 flex-col gap-3.5 py-5 pr-4 pl-6">
        <BackendBanner />
        <main className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
          <Outlet />
        </main>
        <TaskBar />
      </div>
      <ToastStack />
      <ConfirmHost />
    </div>
  )
}
