import { access, readFile, readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const repoRoot = fileURLToPath(new URL('..', import.meta.url))

export async function exists(path) {
  try {
    await access(join(repoRoot, path))
    return true
  } catch {
    return false
  }
}

export async function readJson(path) {
  return JSON.parse(await readFile(join(repoRoot, path), 'utf8'))
}

export async function extensionPackages(workspace = repoRoot) {
  const extensions = join(workspace, 'extensions')
  const packages = []
  for (const entry of await readdir(extensions, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    try {
      const file = join(extensions, entry.name, 'package.json')
      packages.push({ directory: entry.name, manifest: JSON.parse(await readFile(file, 'utf8')) })
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return packages
}

export async function filesUnder(directory) {
  const entries = await readdir(join(repoRoot, directory), { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(repoRoot, join(entry.parentPath, entry.name)).replaceAll(sep, '/'))
}

export function hasCoreEntry(pkg) {
  const entry = './dist/index.js'
  const types = './dist/index.d.ts'
  const root = pkg.exports?.['.']
  return (
    pkg.main === entry &&
    pkg.module === entry &&
    pkg.types === types &&
    root?.import === entry &&
    root.types === types &&
    !root.require
  )
}

/**
 * @param {readonly string[]} errors
 * @param {readonly string[]} messages
 * @param {Record<string, unknown>} [details] Fields for checks that support --json.
 */
export function reportContract(errors, messages, details) {
  const ok = errors.length === 0
  if (details && process.argv.includes('--json')) {
    console.log(JSON.stringify({ ok, ...details, errors }, null, 2))
  } else if (ok) {
    for (const message of messages) console.log(`[OK] ${message}`)
  } else {
    for (const error of errors) console.error(`[ERROR] ${error}`)
  }
  process.exitCode = ok ? 0 : 1
}
