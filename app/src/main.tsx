import '@fontsource-variable/jetbrains-mono'
import '@fontsource-variable/noto-sans-jp'
import '@fontsource-variable/noto-sans-sc'
import '@fontsource-variable/sora'
import './styles/index.css'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { browserEndpoint, startBackendLink } from './api/backend'
import { api } from './api/client'
import type { BackendEndpoint } from './api/types'
import { createErrorReporter, installErrorHandlers } from './diagnostics/errorReporter'
import { startI18n } from './i18n'
import { TextMenu } from './features/text-menu/TextMenu'
import { setWindowTheme, writeErrorLog } from './platform/tauri'
import { createAppRouter } from './routes/router'
import { useBackendStore } from './stores/backend'
import { startAppearanceSync } from './theme/appearance'

async function start(container: HTMLElement) {
  // The web view's own menu offers what this app does not have, such as going back or printing.
  window.addEventListener('contextmenu', (event) => event.preventDefault(), { capture: true })

  const report = createErrorReporter({
    isBackendReady: () => useBackendStore.getState().status === 'ready',
    send: api.reportClientError,
    log: writeErrorLog,
  })
  installErrorHandlers(report)
  startAppearanceSync({ onThemeChange: setWindowTheme })
  startI18n()

  let endpoint: BackendEndpoint | null = browserEndpoint()
  if (import.meta.env.MODE === 'mock') {
    const mocks = await import('./mocks/browser')
    await mocks.startMocks()
    endpoint = mocks.MOCK_ENDPOINT
  }
  startBackendLink(endpoint)

  const queryClient = new QueryClient()
  useBackendStore.subscribe((state, previous) => {
    // Data from an earlier backend process is stale.
    if (state.status === 'ready' && previous.status !== 'ready') {
      void queryClient.invalidateQueries()
    }
  })

  createRoot(container, {
    // Errors an error boundary catches never reach `window.onerror`.
    onCaughtError: (error) => void report('error', error),
  }).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={createAppRouter()} />
        <TextMenu />
      </QueryClientProvider>
    </StrictMode>,
  )
}

const container = document.getElementById('root')
if (container) void start(container)
