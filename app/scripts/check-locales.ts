/**
 * Checks the translation files the app and the backend share
 * (`backend/irodori_tts/locales/<language>/<namespace>.json`) against the code of both:
 *
 * - every language has the same keys;
 * - every key named in the code exists;
 * - every key is named somewhere, in full or by a template (`page_models.step_${step}`);
 * - no text is empty: the app would show its key instead;
 * - a text has the same placeholders in every language, and a counted one every plural form;
 * - no text has an ellipsis: it reads as if it had been cut off;
 * - a renamed key kept for old records (`moved_messages.py`) leads to a key that exists.
 *
 * A key therefore has to stand in the code as one string. A template needs something after the
 * namespace, or it would name every key there is.
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const locales = path.join(repo, 'backend/irodori_tts/locales')
const MOVED = 'backend/irodori_tts/desktop/moved_messages.py'
const SOURCES = ['app/src', 'app/src-tauri/src', 'backend/irodori_tts', 'backend/irodori_cli.py']
/** Endings of file names, which look like the key of a namespace: `worker.log`. */
const FILE_ENDINGS = new Set(['json', 'log', 'md', 'py', 'txt', 'wav'])

const ELLIPSIS = /…|⋯|\.{3}|。{3}/
/** Where an ellipsis belongs: it is part of Japanese lines or of how they are read. */
const ELLIPSIS_ALLOWED = new Set([
  // The recordings of the example projects.
  'app/src/mocks/models.ts',
  // Where long texts may be cut.
  'backend/irodori_tts/desktop/long_text.py',
])

type Node = { [name: string]: string | Node }

function flatten(prefix: string, node: Node, into: Map<string, string>): Map<string, string> {
  for (const [name, value] of Object.entries(node)) {
    if (typeof value === 'string') into.set(prefix + name, value)
    else flatten(`${prefix}${name}.`, value, into)
  }
  return into
}

const problems: string[] = []

const placeholders = (text: string) =>
  [...new Set([...text.matchAll(/\{(\w+)/g)].map(([, name]) => name!))].sort().join(', ')

/** The keys as the code names them, each with its placeholders: a counted text is one key, not one
 * for each plural form. */
async function keysOf(language: string): Promise<Map<string, string>> {
  const written = new Map<string, string>()
  for (const file of await readdir(path.join(locales, language))) {
    const text = await readFile(path.join(locales, language, file), 'utf8')
    flatten(`${path.basename(file, '.json')}.`, JSON.parse(text) as Node, written)
    for (const line of text.split('\n'))
      if (ELLIPSIS.test(line)) problems.push(`${language}/${file}: ellipsis in ${line.trim()}`)
  }
  const forms = new Intl.PluralRules(language).resolvedOptions().pluralCategories
  const keys = new Map<string, string>()
  for (const [key, text] of written) {
    if (!text.trim()) problems.push(`${language}: ${key} is empty`)
    const base = key.replace(/_(one|other)$/, '')
    const counted = written.has(`${base}_other`)
    // The form for one may leave the number out; the other names everything.
    if (!counted || key.endsWith('_other')) keys.set(counted ? base : key, placeholders(text))
    if (!counted && key.endsWith('_one') && text.includes('{count}'))
      problems.push(`${language}: ${key} has no ${base}_other`)
    if (counted) {
      for (const form of forms)
        if (!written.has(`${base}_${form}`)) problems.push(`${language}: no ${base}_${form}`)
    }
  }
  return keys
}

async function sources(): Promise<{ name: string; text: string }[]> {
  const names: string[] = []
  for (const source of SOURCES) {
    if (path.extname(source)) {
      names.push(source)
      continue
    }
    for (const entry of await readdir(path.join(repo, source), { recursive: true }))
      names.push(`${source}/${entry.replaceAll('\\', '/')}`)
  }
  const code = names.filter(
    (name) =>
      /\.(tsx?|py|rs)$/.test(name) &&
      !/\.test\.tsx?$|\/i18n\/catalogues\.ts$|\/api\/schema\.d\.ts$/.test(name) &&
      name !== MOVED,
  )
  return Promise.all(
    code.map(async (name) => ({ name, text: await readFile(path.join(repo, name), 'utf8') })),
  )
}

const [english, ...others] = await Promise.all(['en', 'zh-CN'].map(keysOf))
const keys = new Set(english!.keys())
for (const other of others) {
  for (const [key, names] of english!) {
    const found = other.get(key)
    if (found === undefined) problems.push(`only in en: ${key}`)
    else if (found !== names)
      problems.push(`${key}: placeholders ${names} in en, ${found} beside it`)
  }
  for (const key of new Set(other.keys()).difference(keys)) problems.push(`not in en: ${key}`)
}

const namespaces = [...new Set([...keys].map((key) => key.split('.')[0]))].join('|')
const quoted = new RegExp(`(["'\`])((?:${namespaces})\\.[A-Za-z0-9_.]+)\\1`, 'g')
const template = new RegExp(`(["\`])((?:${namespaces})\\.[A-Za-z0-9_.]*\\$?\\{[^"\`\\n]*)\\1`, 'g')
const used = new Set<string>()
for (const { name, text } of await sources()) {
  if (text.includes('…') && !ELLIPSIS_ALLOWED.has(name))
    problems.push(`${name}: an ellipsis; texts are written out`)
  // The mock backend repeats messages of the real one; they do not keep a key alive.
  const counts = !name.startsWith('app/src/mocks/')
  for (const [, , key] of text.matchAll(quoted)) {
    if (keys.has(key!)) {
      if (counts) used.add(key!)
    } else if (!FILE_ENDINGS.has(key!.split('.').at(-1)!)) problems.push(`${name}: no key ${key}`)
  }
  for (const [, , pattern] of text.matchAll(template)) {
    const fixed = pattern!.split(/\$?\{[^}]*\}/)
    if (/^[^.]+\.$/.test(fixed[0]!)) {
      problems.push(`${name}: ${pattern} could be any key of its namespace`)
      continue
    }
    const matching = new RegExp(`^${fixed.map((part) => RegExp.escape(part)).join('.+')}$`)
    const found = [...keys].filter((key) => matching.test(key))
    if (!found.length) problems.push(`${name}: no key like ${pattern}`)
    for (const key of found) if (counts) used.add(key)
  }
}
for (const key of keys.difference(used)) problems.push(`never used: ${key}`)

const moved = await readFile(path.join(repo, MOVED), 'utf8')
for (const [, from, to] of moved.matchAll(/"([^"]+)":\s*"([^"]+)"/g)) {
  if (!keys.has(to!)) problems.push(`${MOVED}: ${from} leads to ${to}, which does not exist`)
  if (keys.has(from!)) problems.push(`${MOVED}: ${from} still exists`)
}

if (problems.length) {
  console.error(problems.sort().join('\n'))
  process.exit(1)
}
console.log(`${keys.size} translation keys, all used and in every language.`)
