import path from 'node:path'
import { defineConfig, searchForWorkspaceRoot, type PluginOption } from 'vite'
import vue from '@vitejs/plugin-vue'
import UnoCSS from 'unocss/vite'
import { federation } from '@module-federation/vite'
import {
  createUiSourceAliases,
  isPathInside,
  resolveUiSourceForVite,
  uiSourceDedupe,
  type UiSourcePackage,
} from '../scripts/ui-source.mjs'
import packageJson from '../apps/web/package.json'

interface Producer {
  inkcre: { module_federation: { host_sdk_version: string } }
  devDependencies: { '@inkcre/ui-web': string; 'sass-embedded'?: string }
}

function singleton(requiredVersion: string) {
  return { singleton: true, requiredVersion }
}

export function remote(name: string, root: string, pkg: Producer, ...plugins: PluginOption[]) {
  const host = packageJson.dependencies
  return defineConfig(async ({ command }) => {
    const ui = pkg.devDependencies['sass-embedded'] ? await resolveUiSourceForVite(command) : null
    return {
      base: './',
      build: { target: 'es2022', outDir: 'dist/web', sourcemap: true },
      ...componentStyles(root, ui),
      plugins: [
        vue(),
        ui && UnoCSS({ configFile: path.resolve(root, '../../apps/web/uno.config.ts') }),
        ...plugins,
        federation({
          name,
          filename: 'remoteEntry.js',
          manifest: true,
          exposes: { '.': path.resolve(root, 'src/index.ts') },
          shared: {
            '@inkcre/ui-web': singleton(pkg.devDependencies['@inkcre/ui-web']),
            vue: singleton(host.vue),
            pinia: singleton(host.pinia),
            'vue-router': singleton(host['vue-router']),
            '@vueuse/core': singleton(host['@vueuse/core']),
            zod: singleton(host.zod),
            '@inkcre/core': singleton(pkg.inkcre.module_federation.host_sdk_version),
          },
        }),
      ],
    }
  })
}

function componentStyles(root: string, ui: UiSourcePackage | null) {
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
    server: { fs: { allow: [searchForWorkspaceRoot(root), ui.root] } },
  }
}
