import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { loadConfigFromFile } from 'vite'
import { extensionPackages, repoRoot } from '../contract-files.mjs'
import { createUiSourceTsconfig, uiSourceForVite } from '../ui-source.ts'

const require = createRequire(import.meta.url)

void test('Vite and the checker resolve the same external UI files in development only', async (context) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'inkcre-ui-types-')))
  context.after(() => rm(root, { recursive: true, force: true }))
  const appRoot = join(root, 'impl-ts/apps/web')
  const uiRoot = join(root, 'ui/packages/web')
  const runtimeRoot = join(root, 'impl-ts/.runtime/ui-source')
  for (const path of [join(appRoot, 'src'), uiRoot, runtimeRoot]) {
    await mkdir(path, { recursive: true })
  }
  const files = {
    '@inkcre/ui-web': 'src/index.ts',
    '@inkcre/ui-web/styles': 'styles/index.scss',
    '@inkcre/ui-web/styles/functions': 'styles/_functions.scss',
    '@inkcre/ui-web/styles/mixins': 'styles/_mixins.scss',
    '@inkcre/ui-web/tokens/ref': 'styles/tokens/_ref.scss',
    '@inkcre/ui-web/tokens/sys': 'styles/tokens/_sys.scss',
    '@inkcre/ui-web/tokens/comp': 'styles/tokens/_comp.scss',
    '@inkcre/ui-web/utils': 'src/utils/index.ts',
    '@inkcre/ui-web/locales': 'src/locales/index.ts',
    '@inkcre/ui-web/uno': 'styles/uno/preset-ink.ts',
  }
  for (const file of [...Object.values(files), 'src/components.d.ts']) {
    await mkdir(dirname(join(uiRoot, file)), { recursive: true })
    await writeFile(join(uiRoot, file), '')
  }
  await writeFile(join(uiRoot, 'package.json'), '{"name":"@inkcre/ui-web","version":"1.0.0"}')
  context.after(() => process.chdir(repoRoot))
  process.env.INKCRE_UI_SOURCE_ROOT = uiRoot
  const uiSource = uiSourceForVite('serve')
  assert.throws(() => uiSourceForVite('build'), /development-only/)
  const tsconfig = createUiSourceTsconfig(uiSource, appRoot, runtimeRoot)
  const roots = [
    'apps/web',
    ...(await extensionPackages())
      .filter(({ manifest }) => manifest.devDependencies['sass-embedded'])
      .map(({ directory }) => 'extensions/' + directory),
  ]
  for (const dir of roots) {
    process.chdir(join(repoRoot, dir))
    const { config } = await loadConfigFromFile(
      { command: 'serve', mode: 'development' },
      join(repoRoot, dir, 'vite.config.ts')
    )
    assert.ok(config.server.fs.allow.includes(uiRoot), dir)
    assert.deepEqual(config.resolve.dedupe, ['unocss', 'vue'])
    for (const [name, file] of Object.entries(files)) {
      const alias = config.resolve.alias.find(
        ({ find }) => find instanceof RegExp && find.test(name)
      )
      assert.equal(alias?.replacement, join(uiRoot, file), dir + ' ' + name)
      assert.deepEqual(tsconfig.compilerOptions.paths[name], [alias.replacement])
    }
  }
  delete process.env.INKCRE_UI_SOURCE_ROOT
  assert.equal(uiSourceForVite('build'), null)
  const uiEntry = join(uiRoot, 'src/index.ts')
  await writeFile(
    join(appRoot, 'tsconfig.app.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: 'ES2020',
        module: 'ESNext',
        moduleResolution: 'bundler',
        rootDir: join(root, 'impl-ts'),
      },
    })
  )
  await writeFile(join(appRoot, 'env.d.ts'), '')
  await writeFile(join(appRoot, 'src/index.ts'), "export { value } from '@inkcre/ui-web'\n")
  await writeFile(uiEntry, 'export const value: number = 1\n')
  const configPath = join(runtimeRoot, 'tsconfig.json')
  await writeFile(configPath, JSON.stringify(tsconfig))
  const check = () =>
    spawnSync(process.execPath, [require.resolve('typescript/lib/tsc'), '-p', configPath], {
      cwd: appRoot,
      encoding: 'utf8',
    })
  const valid = check()
  assert.equal(valid.status, 0, valid.stdout + valid.stderr)
  await writeFile(uiEntry, 'export const value: number = "wrong"\n')
  const invalid = check()
  assert.notEqual(invalid.status, 0)
  assert.match(invalid.stdout, /TS2322/)
})

void test('Web development ensures the database before the host', async (context) => {
  const bin = await mkdtemp(join(tmpdir(), 'inkcre-dev-'))
  context.after(() => rm(bin, { recursive: true, force: true }))
  await writeFile(
    join(bin, 'svc'),
    '#!/bin/sh\nif [ "$1" = dev ]; then echo "$3" >> "$CALLS"; fi\n',
    {
      mode: 0o755,
    }
  )
  await writeFile(join(bin, 'docker'), '#!/bin/sh\nexit 0\n', {
    mode: 0o755,
  })
  const run = spawnSync(process.execPath, [join(repoRoot, 'scripts/dev.mjs'), 'web'], {
    env: { PATH: bin, CALLS: join(bin, 'calls'), INKCRE_DATABASE_PROVIDER: 'local' },
    encoding: 'utf8',
  })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(await readFile(join(bin, 'calls'), 'utf8'), 'database\nweb\n')
})
