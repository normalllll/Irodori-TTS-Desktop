import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { DEFAULT_VOICE, type GenerationSettings, type ParsedItem } from '@/api/generation'
import type { SourceMode, Stash } from './settings'

export interface BatchState {
  format: 'lines' | 'csv' | 'tsv'
  text: string
  /** An imported file; it is read instead of the pasted text. */
  path: string | null
  taskId: string | null
  /** The ids of the records that existed before the run, to tell its own apart. */
  before: string[]
  items: ParsedItem[]
}

export interface GenerateState {
  voiceId: string
  text: string
  modes: Record<string, SourceMode>
  stashes: Record<string, Stash>
  /**
   * Each edited voice's settings. Fields are drawn from here: it changes within the keystroke,
   * which the query cache does not, and a controlled field would lose its cursor.
   */
  drafts: Record<string, GenerationSettings>
  /** The running generation. */
  taskId: string | null
  /** The record shown in the output section; `null` is the newest. */
  outputId: string | null
  /** Why the last generation did not happen. */
  error: string | null
  batch: BatchState
  setVoice: (voiceId: string) => void
  setText: (text: string) => void
  setMode: (voiceId: string, mode: SourceMode) => void
  setBatch: (patch: Partial<BatchState>) => void
}

export const GENERATE_KEY = 'irodori.generate'

export const EMPTY_BATCH: BatchState = {
  format: 'lines',
  text: '',
  path: null,
  taskId: null,
  before: [],
  items: [],
}

export const useGenerateStore = create<GenerateState>()(
  persist(
    (set) => ({
      voiceId: DEFAULT_VOICE,
      text: '',
      modes: {},
      stashes: {},
      drafts: {},
      taskId: null,
      outputId: null,
      error: null,
      batch: EMPTY_BATCH,
      setVoice: (voiceId) => set({ voiceId, error: null }),
      setText: (text) => set({ text }),
      setMode: (voiceId, mode) => set((state) => ({ modes: { ...state.modes, [voiceId]: mode } })),
      setBatch: (patch) => set((state) => ({ batch: { ...state.batch, ...patch } })),
    }),
    {
      name: GENERATE_KEY,
      // What is running or shown belongs to this session of the app.
      partialize: ({ voiceId, text, modes, stashes }) => ({ voiceId, text, modes, stashes }),
    },
  ),
)
