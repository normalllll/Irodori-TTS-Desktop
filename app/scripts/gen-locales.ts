/**
 * Generates `src/i18n/catalogues.ts`, which imports every translation file the backend shares
 * with the app: `backend/irodori_tts/locales/<language>/<namespace>.json`.
 *
 * `bun scripts/gen-locales.ts` writes the file; `--check` fails when it is stale. Run it after
 * adding or removing a namespace file.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import * as prettier from 'prettier'

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const locales = path.resolve(app, '../backend/irodori_tts/locales')
const target = path.join(app, 'src/i18n/catalogues.ts')

function identifier(language: string, namespace: string): string {
  const words = `${language}_${namespace}`.split(/[^A-Za-z0-9]+/).filter(Boolean)
  return words
    .map((word, index) => (index ? word[0]!.toUpperCase() + word.slice(1) : word))
    .join('')
}

async function generate(): Promise<string> {
  const languages = (await readdir(locales, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  const imports: string[] = []
  const entries: string[] = []
  for (const language of languages) {
    const namespaces = (await readdir(path.join(locales, language)))
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length))
      .sort()
    const members: string[] = []
    for (const namespace of namespaces) {
      const name = identifier(language, namespace)
      imports.push(`import ${name} from '@locales/${language}/${namespace}.json'`)
      members.push(`    ${namespace}: ${name},`)
    }
    entries.push(`  '${language}': {\n${members.join('\n')}\n  },`)
  }
  return [
    '/**',
    ' * Generated from `backend/irodori_tts/locales` by `bun run gen:locales`. Do not edit.',
    ' */',
    '',
    ...imports,
    '',
    'export const catalogues = {',
    ...entries,
    '}',
    '',
  ].join('\n')
}

const options = (await prettier.resolveConfig(target)) ?? {}
const contents = await prettier.format(await generate(), { ...options, filepath: target })
if (process.argv.includes('--check')) {
  const current = await readFile(target, 'utf8').catch(() => '')
  if (current.replace(/\r\n/g, '\n') !== contents) {
    console.error('src/i18n/catalogues.ts is stale: run `bun run gen:locales`.')
    process.exit(1)
  }
} else {
  await writeFile(target, contents)
}
