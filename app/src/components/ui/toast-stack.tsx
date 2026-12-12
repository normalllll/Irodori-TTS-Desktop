import { Toast } from '@base-ui/react/toast'
import {
  CheckmarkCircle20Filled,
  Dismiss16Regular,
  ErrorCircle20Filled,
} from '@fluentui/react-icons'
import { useTranslation } from 'react-i18next'
import { toasts } from './toasts'

function ToastList() {
  const { t } = useTranslation()
  const { toasts: items } = Toast.useToastManager()
  return items.map((toast) => (
    <Toast.Root
      key={toast.id}
      toast={toast}
      className="flex items-start gap-2.5 rounded-card bg-surface p-3 shadow-popover transition-[opacity,transform] duration-200 data-ending-style:translate-x-4 data-ending-style:opacity-0 data-limited:hidden data-starting-style:translate-y-2 data-starting-style:opacity-0"
    >
      {toast.type === 'success' ? (
        <CheckmarkCircle20Filled className="shrink-0 text-success-fg" aria-hidden />
      ) : (
        <ErrorCircle20Filled className="shrink-0 text-danger-fg" aria-hidden />
      )}
      <Toast.Content className="min-w-0 flex-1">
        <Toast.Title className="m-0 text-[13px] font-bold break-words text-fg" />
        <Toast.Description className="m-0 mt-0.5 line-clamp-6 text-xs break-words text-muted select-text" />
      </Toast.Content>
      <Toast.Close
        aria-label={t('app_shell.toast_dismiss')}
        className="flex size-6 shrink-0 items-center justify-center rounded-tag border-0 bg-transparent text-muted hover:text-fg"
      >
        <Dismiss16Regular aria-hidden />
      </Toast.Close>
    </Toast.Root>
  ))
}

export function ToastStack() {
  return (
    <Toast.Provider toastManager={toasts} limit={4}>
      <Toast.Portal>
        <Toast.Viewport className="fixed right-4 bottom-20 z-50 flex w-80 flex-col gap-2">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  )
}
