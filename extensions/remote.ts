import path from 'node:path'
import {
  createUiSourceAliases,
  isPathInside,
  resolveUiSourceForVite,
  uiSourceDedupe,
} from '../scripts/ui-source.mjs'
import packageJson from '../apps/web/package.json'
function mfShared(hostSdkVersion: string, uiVersion: string) {
  return {
    '@inkcre/ui-web': {
      singleton: true,
      requiredVersion: uiVersion,
    },
    vue: { singleton: true, requiredVersion: packageJson.dependencies.vue },
    pinia: { singleton: true, requiredVersion: packageJson.dependencies.pinia },
    'vue-router': {
      singleton: true,
      requiredVersion: packageJson.dependencies['vue-router'],
    },
    '@vueuse/core': {
      singleton: true,
      requiredVersion: packageJson.dependencies['@vueuse/core'],
    },
    zod: { singleton: true, requiredVersion: packageJson.dependencies.zod },
    '@inkcre/core': {
      singleton: true,
      requiredVersion: hostSdkVersion,
      import: false,
    },
  } as const
}

export const build = { target: 'es2022', outDir: 'dist/web', sourcemap: true }

interface Producer {
  inkcre: { module_federation: { host_sdk_version: string } }
  devDependencies: { '@inkcre/ui-web': string }
}

export function remote(
  name: string,
  root: string,
  pkg: Producer,
  exposes: Record<string, string> = {}
) {
  return {
    name,
    filename: 'remoteEntry.js',
    manifest: true,
    exposes: { '.': path.resolve(root, 'src/index.ts'), ...exposes },
    shared: mfShared(
      pkg.inkcre.module_federation.host_sdk_version,
      pkg.devDependencies['@inkcre/ui-web']
    ),
  }
}

export async function componentStyles(command: 'serve' | 'build', root: string, workspace: string) {
  const ui = await resolveUiSourceForVite(command)
  const components = [path.resolve(root, 'src/components')]
  if (ui) components.push(path.resolve(ui.root, 'src/components'))
  function additionalData(source: string, file: string) {
    return components.some((dir) => isPathInside(dir, file))
      ? `@use "@inkcre/ui-web/styles/mixins" as *;@use "@inkcre/ui-web/styles/functions" as *;${source}`
      : source
  }
  const css = { preprocessorOptions: { scss: { additionalData } } }
  if (!ui) return { css }
  return {
    css,
    resolve: { alias: createUiSourceAliases(ui), dedupe: uiSourceDedupe },
    optimizeDeps: { exclude: ['@inkcre/ui-web'] },
    server: { fs: { allow: [workspace, ui.root] } },
  }
}
