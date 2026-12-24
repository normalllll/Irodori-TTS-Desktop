import { setupWorker } from 'msw/browser'
import { handlers } from './handlers'
import { startSeededTraining } from './models'

export { MOCK_ENDPOINT } from './handlers'

export async function startMocks(): Promise<void> {
  startSeededTraining()
  await setupWorker(...handlers).start({ onUnhandledRequest: 'bypass' })
}
