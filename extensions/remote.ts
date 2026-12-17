import path from 'node:path'
import { defineConfig, mergeConfig, type UserConfig, type PluginOption } from 'vite'
import vue from '@vitejs/plugin-vue'
import UnoCSS from 'unocss/vite'
import { federation } from '@module-federation/vite'
import { uiSourceForVite } from '../scripts/ui-source'
import { uiViteConfig } from '../scripts/ui-vite'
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
  return defineConfig(({ command }) => {
    const ui = pkg.devDependencies['sass-embedded'] ? uiSourceForVite(command) : null
    const config: UserConfig = {
      base: './',
      build: { target: 'es2022', outDir: 'dist/web', sourcemap: true },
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
    return mergeConfig(config, uiViteConfig(root, ui, 'extension'))
  })
}
