import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router'
import { AppShell } from '@/shell/AppShell'
import { PageError } from '@/shell/PageError'
import { GeneratePage } from './GeneratePage'
import { ModelsPage } from './ModelsPage'
import { SettingsPage } from './SettingsPage'
import { StartPage } from './StartPage'

const rootRoute = createRootRoute({ component: AppShell })

export interface GenerateSearch {
  /** The LoRA model to select: a trained run's id or an imported model's folder name. */
  loraModel?: string
}

export type ModelStep = 'recordings' | 'preprocess' | 'training'

export interface ModelsSearch {
  /** `project:<id>` or `lora:<id>`. */
  model?: string
  step?: ModelStep
  /** Opens the new-model flow. */
  create?: boolean
}

const MODEL_STEPS: readonly ModelStep[] = ['recordings', 'preprocess', 'training']

const optionalString = (value: unknown) =>
  typeof value === 'string' && value !== '' ? value : undefined

function validateGenerateSearch(search: Record<string, unknown>): GenerateSearch {
  return { loraModel: optionalString(search.loraModel) }
}

function validateModelsSearch(search: Record<string, unknown>): ModelsSearch {
  return {
    model: optionalString(search.model),
    step: MODEL_STEPS.find((step) => step === search.step),
    create: search.create === true || search.create === 'true' ? true : undefined,
  }
}

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/start' })
  },
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  createRoute({ getParentRoute: () => rootRoute, path: '/start', component: StartPage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/generate',
    component: GeneratePage,
    validateSearch: validateGenerateSearch,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/models',
    component: ModelsPage,
    validateSearch: validateModelsSearch,
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: SettingsPage }),
])

export function createAppRouter(history?: RouterHistory) {
  // A page that fails to render is replaced inside the shell, which stays usable.
  return createRouter({ routeTree, history, defaultErrorComponent: PageError })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}
