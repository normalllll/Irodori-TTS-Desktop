/**
 * Generates `src/api/schema.d.ts` from the backend's OpenAPI description.
 *
 * `bun scripts/gen-api.ts` writes the file; `--check` fails when it is stale. The backend's
 * Python is `backend/.venv`, or the interpreter named by `IRODORI_PYTHON`.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import openapiTS, { astToString } from 'openapi-typescript'
import * as prettier from 'prettier'

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const backend = path.resolve(app, '../backend')
const target = path.join(app, 'src/api/schema.d.ts')
const banner =
  '/**\n * Generated from the backend OpenAPI description by `bun run gen:api`. Do not edit.\n */\n\n'

function python(): string {
  if (process.env.IRODORI_PYTHON) return process.env.IRODORI_PYTHON
  return process.platform === 'win32'
    ? path.join(backend, '.venv/Scripts/python.exe')
    : path.join(backend, '.venv/bin/python')
}

async function generate(): Promise<string> {
  const exported = Bun.spawnSync([python(), '-m', 'scripts.export_openapi'], {
    cwd: backend,
    env: { ...process.env, PYTHONUTF8: '1' },
    stderr: 'pipe',
  })
  if (exported.exitCode !== 0) {
    throw new Error(`Exporting the OpenAPI description failed:\n${exported.stderr.toString()}`)
  }
  const schema: unknown = JSON.parse(exported.stdout.toString())
  const ast = await openapiTS(schema as Parameters<typeof openapiTS>[0])
  const options = (await prettier.resolveConfig(target)) ?? {}
  return prettier.format(banner + astToString(ast), { ...options, filepath: target })
}

async function current(): Promise<string | null> {
  try {
    return await readFile(target, 'utf8')
  } catch {
    return null
  }
}

const text = await generate()
if (process.argv.includes('--check')) {
  if ((await current())?.replace(/\r\n/g, '\n') !== text) {
    console.error('src/api/schema.d.ts is stale: run `bun run gen:api`.')
    process.exit(1)
  }
  console.log('src/api/schema.d.ts is current.')
} else {
  await writeFile(target, text)
  console.log(`Wrote ${path.relative(app, target)}.`)
}
