import { setupWorker } from 'msw/browser'
import { handlers } from './handlers'

export { MOCK_ENDPOINT } from './handlers'

export async function startMocks(): Promise<void> {
  await setupWorker(...handlers).start({ onUnhandledRequest: 'bypass' })
}
