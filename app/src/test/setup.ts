import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, expect } from 'bun:test'
import { FakeMediaQueries } from './fakeMediaQueries'

GlobalRegistrator.register({ url: 'http://localhost/', width: 1280, height: 720 })

// Testing Library binds to the document when it is first imported, so these follow the registration.
const matchers = await import('@testing-library/jest-dom/matchers')
// The declared default export is not a matcher.
expect.extend(matchers as Omit<typeof matchers, 'default'>)
const { cleanup } = await import('@testing-library/react')

beforeEach(() => {
  const media = new FakeMediaQueries()
  window.matchMedia = media.matchMedia
  // There is no layout, and the router scrolls on navigation.
  window.scrollTo = () => {}
})

afterEach(() => cleanup())
