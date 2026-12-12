import { fork, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import getPort from 'get-port'
import colors from 'picocolors'
import sirv from 'sirv'

async function buildExtension(cwd: string) {
  const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const child = spawn(pnpm, ['run', 'build'], { cwd, stdio: 'inherit' })
  const [code, signal] = await once(child, 'close')
  if (code !== 0) throw new Error(`extension build stopped: ${signal ?? code}`)
}

export async function extensionDevServer(root: string, active: string[]): Promise<Plugin> {
  const builds = new Map<string, string>()
  const dev = new Map<string, { dir: string; port: number }>()
  const proxy: Record<string, { target: string; changeOrigin: boolean }> = {}
  let nextPort = 4000
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const id = item.name
    if (!item.isDirectory() || id.startsWith('.') || id === 'node_modules') continue
    const dir = path.join(root, id)
    if (!active.includes(id)) {
      builds.set(id, dir)
      continue
    }
    const port = await getPort({ port: nextPort })
    nextPort = port + 1
    dev.set(id, { dir, port })
    proxy[`^/${id}/web`] = { target: `http://127.0.0.1:${port}`, changeOrigin: true }
  }

  return {
    name: 'vite-plugin-extension-manager',
    config: () => ({ server: { proxy } }),
    async configureServer(server) {
      for (const [id, dir] of builds) {
        server.middlewares.use(
          `/${id}/web`,
          sirv(path.join(dir, 'dist/web'), { dev: true, single: true })
        )
      }
      // Register routes before Vite's fallback, but never hold up the host for cold builds.
      async function buildMissing() {
        for (const [id, dir] of builds) {
          if (existsSync(path.join(dir, 'dist/web/index.html'))) continue
          server.config.logger.info(colors.yellow(`[${id}] Building missing extension`))
          try {
            await buildExtension(dir)
          } catch (error) {
            server.config.logger.error(`[${id}] Failed to build extension: ${String(error)}`)
          }
        }
      }
      void buildMissing()
      for (const [id, { dir, port }] of dev) {
        try {
          const entry = new URL('./serve-extension.ts', import.meta.url)
          const child = fork(entry, [id, String(port)], { cwd: dir, execArgv: [] })
          server.httpServer?.once('close', () => {
            if (child.connected) child.disconnect()
          })
          await new Promise<void>((resolve, reject) => {
            child.once('message', () => resolve())
            child.once('error', reject)
            child.once('exit', (code) => reject(new Error(`Vite exited with code ${code}`)))
          })
          server.config.logger.info(colors.green(`[${id}] /${id}/web/`))
        } catch (error) {
          server.config.logger.error(`[${id}] Failed to start dev server: ${String(error)}`)
        }
      }
    },
  }
}
