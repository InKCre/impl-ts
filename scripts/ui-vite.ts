import { resolve } from 'node:path'
import { searchForWorkspaceRoot, type UserConfig } from 'vite'
import { isPathInside, uiSourceDedupe, type UiSource } from './ui-source'

export function uiViteConfig(
  root: string,
  ui: UiSource | null,
  target: 'web' | 'extension'
): UserConfig {
  const web = target === 'web'
  const own = (web ? ['components', 'views', 'extensions'] : ['components']).map((dir) =>
    resolve(root, 'src', dir)
  )
  const components = ui && resolve(ui.root, 'src/components')
  const common =
    '@use "@inkcre/ui-web/styles/mixins" as *;@use "@inkcre/ui-web/styles/functions" as *;'
  function additionalData(source: string, file: string) {
    if (own.some((dir) => isPathInside(dir, file)))
      return common + (web ? '@use "@/styles/index.scss" as *;' : '') + source
    return components && isPathInside(components, file) ? common + source : source
  }
  const css = { preprocessorOptions: { scss: { additionalData } } }
  if (!ui) return { css }
  return {
    css,
    resolve: {
      alias: ui.entries.map(({ name, path }) => ({
        find: new RegExp(`^${name}$`),
        replacement: path,
      })),
      dedupe: uiSourceDedupe,
    },
    optimizeDeps: { exclude: ['@inkcre/ui-web'] },
    server: { fs: { allow: [searchForWorkspaceRoot(root), ui.root] } },
  }
}
