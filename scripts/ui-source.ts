import { createHash } from 'node:crypto'
import { accessSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const uiSourceEntries = [
  ['@inkcre/ui-web', 'src/index.ts'],
  ['@inkcre/ui-web/styles', 'styles/index.scss'],
  ['@inkcre/ui-web/styles/functions', 'styles/_functions.scss'],
  ['@inkcre/ui-web/styles/mixins', 'styles/_mixins.scss'],
  ['@inkcre/ui-web/tokens/ref', 'styles/tokens/_ref.scss'],
  ['@inkcre/ui-web/tokens/sys', 'styles/tokens/_sys.scss'],
  ['@inkcre/ui-web/tokens/comp', 'styles/tokens/_comp.scss'],
  ['@inkcre/ui-web/utils', 'src/utils/index.ts'],
  ['@inkcre/ui-web/locales', 'src/locales/index.ts'],
  ['@inkcre/ui-web/uno', 'styles/uno/preset-ink.ts'],
] as const

export const uiSourceDedupe = ['unocss', 'vue']
export type UiSource = ReturnType<typeof resolveUiSourcePackage>

export function isPathInside(directory: string, path: string) {
  const fromRoot = relative(directory, path)
  return !fromRoot.startsWith('..') && !isAbsolute(fromRoot)
}

export function uiSourceFromArgs(args: string[]) {
  const { values } = parseArgs({ args, options: { 'ui-source': { type: 'string' } } })
  const source = values['ui-source']
  const env = process.env.INKCRE_UI_SOURCE_ROOT
  if (source && env) throw new Error('Use either --ui-source or INKCRE_UI_SOURCE_ROOT, not both')
  const input = source ?? env
  if (!input) throw new Error('Pass --ui-source <package-root> or set INKCRE_UI_SOURCE_ROOT')
  return resolveUiSourcePackage(resolve(import.meta.dirname, '..', input))
}

export function resolveUiSourcePackage(input: string) {
  const root = realpathSync(input)
  const pkg: { name?: unknown; version?: unknown } = JSON.parse(
    readFileSync(resolve(root, 'package.json'), 'utf8')
  )
  if (pkg.name !== '@inkcre/ui-web' || typeof pkg.version !== 'string')
    throw new Error(`Expected @inkcre/ui-web and its version in ${root}/package.json`)

  function entry(file: string) {
    const path = resolve(root, file)
    accessSync(path)
    return path
  }
  return {
    root,
    version: pkg.version,
    identity: createHash('sha256').update(root).digest('hex').slice(0, 16),
    entries: uiSourceEntries.map(([name, file]) => ({ name, path: entry(file) })),
    globalComponents: entry('src/components.d.ts'),
  }
}

export function uiSourceForVite(command: 'build' | 'serve') {
  const input = process.env.INKCRE_UI_SOURCE_ROOT
  if (!input) return null
  if (command !== 'serve')
    throw new Error(
      'The UI source overlay is development-only; unset INKCRE_UI_SOURCE_ROOT for builds'
    )
  if (!isAbsolute(input)) throw new Error('INKCRE_UI_SOURCE_ROOT must be an absolute package root')
  return resolveUiSourcePackage(input)
}

export function createUiSourceTsconfig(uiSource: UiSource, appRoot: string, runtimeRoot: string) {
  let rootDir = resolve(appRoot, '../..')
  while (!isPathInside(rootDir, uiSource.root)) {
    const parent = dirname(rootDir)
    if (parent === rootDir) {
      throw new Error('UI source and impl-ts must share a filesystem root for type checking')
    }
    rootDir = parent
  }
  const paths = Object.fromEntries(uiSource.entries.map(({ name, path }) => [name, [path]]))
  const peerPaths = Object.fromEntries(
    uiSourceDedupe.map((specifier) => [specifier, [resolve(appRoot, 'node_modules', specifier)]])
  )

  return {
    extends: resolve(appRoot, 'tsconfig.app.json'),
    compilerOptions: {
      rootDir,
      paths: {
        '@/*': [resolve(appRoot, 'src/*')],
        '@inkcre/core': [resolve(appRoot, '../../packages/core/src/index.ts')],
        '@inkcre/core/*': [resolve(appRoot, '../../packages/core/src/*')],
        ...paths,
        ...peerPaths,
      },
      tsBuildInfoFile: resolve(runtimeRoot, 'tsconfig.ui-source.tsbuildinfo'),
      types: [],
    },
    include: [
      resolve(appRoot, 'env.d.ts'),
      resolve(appRoot, 'src/**/*'),
      uiSource.globalComponents,
    ],
  }
}
