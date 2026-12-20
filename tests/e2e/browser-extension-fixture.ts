import { chromium, test as base, type BrowserContext, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Browser, Reply } from '../../apps/webext/logic/collection/messages'
import type {
  CollectionOperation,
  CollectionResult,
} from '../../apps/webext/logic/collection/runtime'

declare global {
  const chrome: typeof Browser
}

export function collectionSender(page: Page) {
  return async <K extends CollectionOperation>(message: { type: K } & Record<string, unknown>) => {
    const reply: Reply<CollectionResult<K>> = await page.evaluate(
      (input) => chrome.runtime.sendMessage(input),
      message
    )
    if (!reply.ok) throw new Error(reply.error)
    return reply.value
  }
}

const extensionPath = fileURLToPath(
  new URL('../../apps/webext/.output/chrome-mv3', import.meta.url)
)

export const test = base.extend<{
  collectionPermissions: boolean
  extensionRuntime: {
    context: BrowserContext
    restart: (upgrade?: {
      version?: string
      legacyIdentity?: boolean
      relocate?: boolean
    }) => Promise<BrowserContext>
  }
  context: BrowserContext
  extensionId: string
  restartContext: (upgrade?: {
    version?: string
    legacyIdentity?: boolean
    relocate?: boolean
  }) => Promise<BrowserContext>
}>({
  collectionPermissions: [false, { option: true }],
  extensionRuntime: async ({ collectionPermissions, headless }, use) => {
    const executablePath = process.env.INKCRE_CHROMIUM_BINARY
    const profile = await mkdtemp(join(tmpdir(), 'inkcre-webext-test-'))
    let loadedExtension = join(profile, 'fixture-extension')
    await cp(extensionPath, loadedExtension, { recursive: true })
    const originalManifest = JSON.parse(
      await readFile(join(loadedExtension, 'manifest.json'), 'utf8')
    )
    if (collectionPermissions) {
      const manifest = { ...originalManifest }
      manifest.host_permissions = ['http://127.0.0.1/*']
      manifest.permissions = [...new Set([...manifest.permissions, 'bookmarks', 'history'])]
      await writeFile(join(loadedExtension, 'manifest.json'), JSON.stringify(manifest))
    }
    const launch = () =>
      chromium.launchPersistentContext(profile, {
        headless,
        ...(executablePath ? { executablePath } : { channel: 'chromium' }),
        args: [
          `--disable-extensions-except=${loadedExtension}`,
          `--load-extension=${loadedExtension}`,
        ],
      })

    let context = await launch()
    try {
      await use({
        get context() {
          return context
        },
        restart: async (upgrade) => {
          await context.close()
          if (upgrade) {
            if (upgrade.relocate) {
              const relocated = join(profile, 'upgraded-extension')
              await cp(loadedExtension, relocated, { recursive: true })
              loadedExtension = relocated
            }
            const manifest = JSON.parse(
              await readFile(join(loadedExtension, 'manifest.json'), 'utf8')
            )
            if (upgrade.version) manifest.version = upgrade.version
            if (upgrade.legacyIdentity === true) delete manifest.key
            if (upgrade.legacyIdentity === false) manifest.key = originalManifest.key
            await writeFile(join(loadedExtension, 'manifest.json'), JSON.stringify(manifest))
          }
          context = await launch()
          return context
        },
      })
    } finally {
      await context.close()
      await rm(profile, { recursive: true, force: true })
    }
  },
  context: async ({ extensionRuntime }, use) => {
    await use(extensionRuntime.context)
  },
  restartContext: async ({ extensionRuntime }, use) => {
    await use(extensionRuntime.restart)
  },
  extensionId: async ({ context }, use) => {
    let [serviceWorker] = context.serviceWorkers()
    serviceWorker ??= await context.waitForEvent('serviceworker')

    const extensionId = new URL(serviceWorker.url()).hostname
    await use(extensionId)
  },
})

export const dbTest = test.extend<{
  db: { endpoint: string; secret: string }
}>({
  collectionPermissions: true,
  db: async ({ browserName }, use) => {
    const endpoint = process.env.INKCRE_E2E_WEBEXT_PGREST
    const secret = process.env.INKCRE_E2E_WEBEXT_JWT_SECRET
    if (!endpoint || !secret) {
      throw new Error(
        `${browserName} WebExt database scenarios require the disposable runtime from pnpm test:e2e:webext`
      )
    }
    await use({ endpoint: endpoint.replace(/\/$/, ''), secret })
  },
})

export const expect = test.expect
