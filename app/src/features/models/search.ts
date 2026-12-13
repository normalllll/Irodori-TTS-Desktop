import { create } from 'zustand'

/** The model list's search text: shared by the column and the narrow page's menu, and kept
 * while the app runs, not between sessions. */
export const useModelSearch = create<{ query: string; setQuery: (query: string) => void }>()(
  (set) => ({
    query: '',
    setQuery: (query) => set({ query }),
  }),
)
