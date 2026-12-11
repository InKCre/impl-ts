import { spawn } from 'node:child_process'
import path from 'path'
import fs from 'fs'
import { Plugin, ViteDevServer, createServer } from 'vite'
import getPort from 'get-port'
import colors from 'picocolors'
import sirv from 'sirv'

interface ExtensionDevOptions {
  dir?: string
  active: string[]
  exclude?: string[]
}

interface ExtensionInfo {
  id: string
  dir: string
  mode: 'dev' | 'static'
  port?: number
}

function buildExtension(extension: ExtensionInfo) {
  return new Promise<void>((resolve, reject) => {
    const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
    const child = spawn(pnpm, ['run', 'build'], {
      cwd: extension.dir,
      env: process.env,
      stdio: 'inherit',
    })

    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolve()
        return
      }
      reject(
        new Error(
          signal
            ? `extension build stopped by ${signal}`
            : `extension build exited with code ${code ?? 'unknown'}`
        )
      )
    })
  })
}

export async function useExtensionDevServer(options: ExtensionDevOptions) {
  const rootDir = process.cwd()
  const extBaseDir = path.resolve(rootDir, options.dir || 'extensions')
  const excludeList = new Set(options.exclude || [])
  const activeSet = new Set(options.active)

  const extensions: ExtensionInfo[] = []

  if (fs.existsSync(extBaseDir)) {
    const items = fs.readdirSync(extBaseDir, { withFileTypes: true })

    let portCursor = 4000

    for (const item of items) {
      if (
        !item.isDirectory() ||
        excludeList.has(item.name) ||
        item.name.startsWith('.') ||
        item.name === 'node_modules'
      )
        continue

      const extId = item.name
      const extDir = path.join(extBaseDir, extId)
      const isDev = activeSet.has(extId)

      let port: number | undefined
      if (isDev) {
        port = await getPort({ port: portCursor })
        portCursor = port + 1
      }

      extensions.push({
        id: extId,
        dir: extDir,
        mode: isDev ? 'dev' : 'static',
        port,
      })
    }
  }

  const proxyConfig: Record<string, any> = {}
  extensions
    .filter((e) => e.mode === 'dev')
    .forEach((e) => {
      proxyConfig[`^/${e.id}/web`] = {
        target: `http://localhost:${e.port}`,
        changeOrigin: true,
      }
    })

  const plugin: Plugin = {
    name: 'vite-plugin-extension-manager',

    config(config) {
      return {
        server: {
          proxy: {
            ...config.server?.proxy,
            ...proxyConfig,
          },
        },
      }
    },

    configureServer(server: ViteDevServer) {
      const subServers: ViteDevServer[] = []

      const setupStaticExtensions = async () => {
        const staticExts = extensions.filter((e) => e.mode === 'static')

        if (staticExts.length > 0) {
          console.log(
            colors.blue(
              `\n📦 [Extension Manager] Checking builds for ${staticExts.length} static extensions...`
            )
          )
        }

        for (const ext of staticExts) {
          const outDir = path.join(ext.dir, 'dist/web')
          const entryFile = path.join(outDir, 'index.html')

          if (!fs.existsSync(entryFile)) {
            console.log(colors.yellow(`  ⚡ [${ext.id}] Build missing, building now...`))
            try {
              await buildExtension(ext)
              console.log(colors.green(`  ✅ [${ext.id}] Built successfully.`))
            } catch (e) {
              console.error(colors.red(`  ❌ [${ext.id}] Build failed.`), e)
              continue
            }
          }

          const routePrefix = `/${ext.id}/web`

          const serve = sirv(outDir, { dev: true, single: true })

          server.middlewares.use((req, res, next) => {
            if (req.url?.startsWith(routePrefix)) {
              const originalUrl = req.url
              req.url = req.url.slice(routePrefix.length)
              if (req.url === '') req.url = '/'

              serve(req, res, () => {
                req.url = originalUrl
                next()
              })
            } else {
              next()
            }
          })
        }
      }

      const startDevServers = async () => {
        const devExts = extensions.filter((e) => e.mode === 'dev')
        if (devExts.length === 0) return

        console.log(
          colors.cyan(`\n🚀 [Extension Manager] Starting ${devExts.length} dev servers...`)
        )

        for (const ext of devExts) {
          try {
            const subServer = await createServer({
              root: ext.dir,
              configFile: path.resolve(ext.dir, 'vite.config.ts'),
              server: {
                port: ext.port,
                strictPort: true,
                hmr: { port: ext.port },
                middlewareMode: false,
              },
              logLevel: 'error',
            })

            await subServer.listen()
            subServers.push(subServer)

            console.log(
              colors.green(`  ➜ [${ext.id}] Dev Server: `) +
                colors.gray(`http://localhost:${ext.port}`)
            )
          } catch (e) {
            console.error(colors.red(`❌ [${ext.id}] Failed to start dev server:`), e)
          }
        }
      }

      const cleanup = async () => {
        await Promise.all(subServers.map((s) => s.close()))
        subServers.length = 0
      }

      void (async () => {
        await setupStaticExtensions()
        await startDevServers()
      })().catch((error) => {
        server.config.logger.error(`Failed to start joint extension development: ${error}`)
      })

      server.httpServer?.on('close', cleanup)
      process.once('exit', cleanup)
    },
  }

  return { plugin }
}
