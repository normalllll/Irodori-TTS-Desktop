import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const directory = (path: string) => fileURLToPath(new URL(path, import.meta.url))

const root = directory('.')
const source = directory('./src')
// The translations are shared with the Python backend and live beside it.
const locales = directory('../backend/irodori_tts/locales')
// The tag dictionary and the checker's test vectors, shared with the backend's tag checker.
const tags = directory('../backend/irodori_tts/desktop/tags')

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  // The mock service worker must not end up in the application bundle.
  publicDir: mode === 'mock' ? 'mock-public' : false,
  resolve: {
    alias: { '@': source, '@locales': locales, '@tags': tags },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    fs: { allow: [root, locales, tags] },
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    target: 'chrome120',
    outDir: 'dist',
  },
}))
