import { isAbsolute } from 'node:path'
import { defineConfig, type TsdownPlugin } from 'tsdown'

const runtimeSourceMaps: TsdownPlugin = {
  name: 'require-runtime-source-maps',
  generateBundle(_options, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk' || !chunk.fileName.endsWith('.js')) continue
      // Facades and the generated bundler runtime have no source code to map.
      const hasSource = Object.entries(chunk.modules).some(
        ([id, module]) => isAbsolute(id) && module.renderedLength > 0
      )
      if (!hasSource) continue
      const mapFile = chunk.sourcemapFileName
      if (
        !chunk.map?.sources.length ||
        !chunk.map.mappings ||
        !mapFile ||
        bundle[mapFile]?.type !== 'asset'
      ) {
        this.error(`Missing source map for ${chunk.fileName}`)
      }
    }
  },
}

const common = {
  format: 'esm' as const,
  platform: 'neutral' as const,
  target: 'esnext',
  sourcemap: true,
  plugins: [runtimeSourceMaps],
  treeshake: true,
  deps: { neverBundle: true },
  dts: { generator: 'tsc' as const, resolver: 'tsc' as const, sourcemap: true },
}

// Separate graphs keep the SDK's declarations independent of Vue peer dependencies.
export default defineConfig([
  {
    ...common,
    entry: {
      index: 'src/index.ts',
      'browser-automation-protocol': 'src/browser-automation/protocol.ts',
    },
    outDir: 'dist',
    clean: false,
  },
  { ...common, entry: ['src/sdk.ts'], outDir: 'dist/sdk', clean: false },
])
