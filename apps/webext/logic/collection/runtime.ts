import { z } from 'zod'
import { MetaConfigSchema, readConnectionSettings } from '@inkcre/core'
import { browser, type Browser } from 'wxt/browser'
import { contentPart, type SubmitMaterial } from '@inkcre/web-collection'
import { PageCaptureSchema, type PageCapture } from './capture'
import { refreshPeer, peerErrors, databaseURL, materialClient } from './database'
import { fetchMaterial } from './fetch'
import { bookmarkFolders, changeImport, importRuns, importStep, previewImport } from './imports'
import { migrateLegacyStorage, readLegacyValue } from './legacy-storage'
import { siteMatchPattern } from './permissions'
import { coordinate, deliverBatch, queueSubmission } from './outbox'
import {
  ConnectionSchema,
  SettingsSchema,
  allowsAutomatic,
  idbResult,
  transaction,
  connection,
  connections,
  outbox,
  outboxItem,
  saveConnection,
  setSettings,
  settings,
  updateOutbox,
} from './store'

type Sender = Browser.runtime.MessageSender
const tabErrors = new Map<number, string>()
let migrationWarning = ''
let work: Promise<void> | undefined
export function wakeWork(): Promise<void> {
  work ??= (async () => {
    const attempted = new Set<string>()
    while (true) {
      const dispatched = await deliverBatch(attempted)
      const imported = await importStep()
      if (!dispatched && !imported) break
    }
  })().finally(() => {
    work = undefined
  })
  return work
}
export async function refreshPeers(): Promise<void> {
  await Promise.all((await connections()).map(refreshPeer))
}
function httpURL(value: unknown): string {
  const url = z.url().parse(value)
  if (!/^https?:\/\//.test(url)) throw new Error('当前页面不是可采集的在线网页。')
  return url
}
async function activeTab(id?: unknown, expectedURL?: unknown) {
  const tab =
    id === undefined
      ? (await browser.tabs.query({ active: true, lastFocusedWindow: true }))[0]
      : await browser.tabs.get(z.number().int().positive().parse(id))
  if (!tab?.id || !tab.url) throw new Error('未找到当前网页。')
  httpURL(tab.url)
  if (expectedURL !== undefined && tab.url !== expectedURL)
    throw new Error('网页已导航，请重新打开扩展取得内容。')
  return tab as typeof tab & { id: number; url: string }
}
async function sourceTab(sender: Sender) {
  if (sender.id !== browser.runtime.id || !sender.tab?.id || sender.frameId !== 0)
    throw new Error('不接受此页面消息。')
  const tab = await browser.tabs.get(sender.tab.id)
  if (!tab.url || !sender.url || new URL(tab.url).origin !== new URL(sender.url).origin)
    throw new Error('网页已导航，请重新取得内容。')
  httpURL(tab.url)
  return tab as typeof tab & { id: number; url: string }
}
async function automaticAllowed(tab: { url: string; incognito?: boolean }) {
  return (
    !tab.incognito &&
    allowsAutomatic(await settings(), tab.url) &&
    (await browser.permissions.contains({ origins: [siteMatchPattern(tab.url)] }))
  )
}
async function getCapture(tabId: number, selection: boolean): Promise<PageCapture> {
  await browser.scripting.executeScript({
    target: { tabId },
    files: ['/content-scripts/collection.js'],
  })
  return PageCaptureSchema.parse(
    await browser.tabs.sendMessage(tabId, { type: 'collection-capture', selection }, { frameId: 0 })
  )
}
async function enqueueObservation(capture: PageCapture) {
  const config = await settings()
  if (!config.activeConnectionId) throw new Error('请先加入信息库。')
  const target = await connection(config.activeConnectionId)
  const key = capture.material.url
  const scope = `browser-dom:${config.profileId}`
  const observationKey = `${target.id}:${key}`
  const command: SubmitMaterial = {
    request_id: crypto.randomUUID(),
    mode: 'current',
    source: {
      scope,
      key,
      metadata: {
        url: capture.material.url,
        title: capture.material.title,
        canonical: capture.material.canonical,
      },
    },
    material: capture.material,
    parts: capture.parts,
    storage_id: target.storageId,
  }
  return queueSubmission(target.id, command, {
    automatic: true,
    observationKey,
  })
}
export async function syncAutomaticScripts() {
  const existing = (await browser.scripting.getRegisteredContentScripts()).filter(
    (script) => script.id === 'inkcre-auto-collection'
  )
  if (existing.length)
    await browser.scripting.unregisterContentScripts({ ids: existing.map((script) => script.id) })
  const config = await settings()
  const matches = new Set<string>()
  for (const origin of config.origins)
    if (await browser.permissions.contains({ origins: [siteMatchPattern(origin)] }))
      matches.add(siteMatchPattern(origin))
  if (matches.size)
    await browser.scripting.registerContentScripts([
      {
        id: 'inkcre-auto-collection',
        matches: [...matches],
        js: ['content-scripts/collection.js'],
        runAt: 'document_idle',
        persistAcrossSessions: true,
        allFrames: false,
      },
    ])
}
export async function initializeCollection() {
  await migrateLegacyStorage()
  await settings()
  if (!(await connections()).length) {
    const stored = await readLegacyValue('inkcre_app_config')
    try {
      if (stored !== null) {
        const input = typeof stored === 'string' ? JSON.parse(stored) : stored
        const previous = readConnectionSettings(input, MetaConfigSchema.parse(input))
        const migrated = previous.connections.map(({ id, name, config }) =>
          ConnectionSchema.parse({
            id,
            name,
            url: databaseURL(config.INKCRE_PGREST_URL),
            secret: config.INKCRE_JWT_SECRET,
            peerId: config.INKCRE_PEER_ID,
            storageId: -4,
          })
        )
        await transaction(['connections', 'settings'], 'readwrite', async (tx) => {
          if (await idbResult(tx.objectStore('connections').count())) return
          const config = SettingsSchema.parse(
            await idbResult(tx.objectStore('settings').get('current'))
          )
          for (const target of migrated)
            await idbResult(tx.objectStore('connections').put(target, target.id))
          await idbResult(
            tx
              .objectStore('settings')
              .put({ ...config, activeConnectionId: previous.activeConnectionId }, 'current')
          )
        })
      }
    } catch {
      migrationWarning = '旧连接配置不能自动转换，原值已保留。请在下方配置新的数据库连接。'
    }
  }
  await syncAutomaticScripts()
  await browser.alarms.create('inkcre-collection', { periodInMinutes: 1 })
}
export async function collectionStatus() {
  const config = await settings()
  const targets = (await connections()).map(({ secret: _secret, ...target }) => target)
  let confirmed = 0
  const items = (await outbox())
    .reverse()
    .filter((item) => {
      if (item.state !== 'confirmed') return true
      confirmed += 1
      return confirmed <= 100
    })
    .map(({ command: _command, ...item }) => item)
  const imports = (await importRuns()).map(({ remaining, failures, ...run }) => ({
    ...run,
    remainingCount: remaining.length,
    failuresCount: failures.length,
    failures: failures.slice(0, 20),
    sample: remaining.slice(0, 50),
    origins: [...new Set(remaining.map((item) => new URL(item.url).origin))],
  }))
  const raw = await readLegacyValue('tasks')
  let legacyTasks: { id: string; state: string; text: string; url: string }[] = []
  let legacyWarning = ''
  try {
    const tasks = z
      .array(
        z.object({
          id: z.string(),
          type: z.string(),
          state: z.string(),
          parameters: z.record(z.string(), z.unknown()),
        })
      )
      .parse(typeof raw === 'string' ? JSON.parse(raw) : (raw ?? []))
    legacyTasks = tasks
      .filter((task) => task.type === 'taking-note' && task.state !== 'completed')
      .map((task) => ({
        id: task.id,
        state: task.state,
        text: typeof task.parameters.text === 'string' ? task.parameters.text : '',
        url: typeof task.parameters.url === 'string' ? task.parameters.url : '',
      }))
  } catch {
    legacyWarning = '旧待办格式无法自动读取，原数据仍保留在扩展内。'
  }
  return {
    config,
    connections: targets,
    peerErrors: peerErrors(),
    items,
    imports,
    migrationWarning,
    legacyWarning,
    legacyTasks,
    tabErrors: Object.fromEntries(tabErrors),
  }
}
export type CollectionStatus = Awaited<ReturnType<typeof collectionStatus>>

type Payload = Record<string, unknown>
type SourceTab = Awaited<ReturnType<typeof sourceTab>>

const contentHandlers = {
  'collection-auto-allowed': async (tab: SourceTab) => ({ allowed: await automaticAllowed(tab) }),
  'collection-observation-error'(tab: SourceTab, message: Payload) {
    tabErrors.set(tab.id, z.string().max(1000).parse(message.error))
  },
  async 'collection-observe'(tab: SourceTab, message: Payload) {
    if (!(await automaticAllowed(tab))) return false
    const capture = PageCaptureSchema.parse(message.capture)
    if (capture.material.url !== tab.url) throw new Error('材料与实际网页不符。')
    if (typeof capture.material.http_status === 'number' && capture.material.http_status >= 400)
      throw new Error('HTTP 错误页未自动保存。')
    const result = await coordinate(() => enqueueObservation(capture))
    void wakeWork()
    return result
  },
}

const pageHandlers = {
  'collection-wake': () => void wakeWork(),
  'collection-status': collectionStatus,
  'collection-folders': bookmarkFolders,
  'collection-save': save,
  'collection-save-draft': save,
  async 'collection-connect'(message: Payload) {
    const connectionId = z.uuid().optional().parse(message.connectionId)
    const existing = connectionId ? await connection(connectionId) : undefined
    const target = ConnectionSchema.parse({
      ...z.record(z.string(), z.unknown()).parse(message.connection),
      id: existing?.id ?? crypto.randomUUID(),
      peerId: existing?.peerId ?? crypto.randomUUID(),
    })
    target.url = databaseURL(target.url)
    await coordinate(() => saveConnection(target))
    if (!existing || target.url !== existing.url || target.secret !== existing.secret)
      void refreshPeer(target)
    void wakeWork()
    return target.id
  },
  async 'collection-check-connection'(message: Payload) {
    await refreshPeer(await connection(z.uuid().parse(message.connectionId)))
  },
  async 'collection-settings'(message: Payload) {
    await coordinate(() => setSettings(SettingsSchema.parse(message.settings)))
    await syncAutomaticScripts()
    void wakeWork()
  },
  async 'collection-enable-origin'(message: Payload) {
    const origin = new URL(httpURL(message.origin)).origin
    if (!(await browser.permissions.contains({ origins: [siteMatchPattern(origin)] })))
      throw new Error('尚未取得站点权限。')
    await coordinate(async () => {
      const config = await settings()
      if (!config.origins.includes(origin)) config.origins.push(origin)
      await setSettings(config)
    })
    await syncAutomaticScripts()
    for (const tab of await browser.tabs.query({ url: siteMatchPattern(origin) }))
      if (tab.id && !tab.incognito && tab.url && new URL(tab.url).origin === origin)
        await browser.scripting
          .executeScript({ target: { tabId: tab.id }, files: ['/content-scripts/collection.js'] })
          .catch(() => undefined)
  },
  async 'collection-read'(message: Payload) {
    return materialClient(await connection(z.uuid().parse(message.connectionId))).read(
      z.number().int().parse(message.blockId)
    )
  },
  async 'collection-retry'(message: Payload) {
    const id = message.id
    if (typeof id !== 'string') return
    const item = await outboxItem(id)
    if (!item || item.state === 'confirmed') return
    if (item.importId) await changeImport(item.importId, 'resume')
    else
      await coordinate(async () => {
        const latest = await outboxItem(id)
        if (latest?.state === 'blocked')
          await updateOutbox({ ...latest, state: 'pending', error: undefined })
      })
    void wakeWork()
  },
  'collection-preview-import'(message: Payload) {
    return previewImport(
      z
        .object({
          kind: z.enum(['bookmarks', 'history']),
          folder: z.string(),
          since: z.number().nonnegative(),
          until: z.number(),
          site: z.string(),
          minVisits: z.number().nonnegative(),
          fetchContent: z.boolean(),
        })
        .parse(message.options)
    )
  },
  async 'collection-control-import'(message: Payload) {
    await changeImport(
      z.uuid().parse(message.id),
      z.enum(['start', 'pause', 'resume', 'retry']).parse(message.action)
    )
    void wakeWork()
  },
}

type Handlers = typeof pageHandlers & typeof contentHandlers
export type CollectionOperation = keyof Handlers
export type CollectionResult<K extends CollectionOperation> = Awaited<ReturnType<Handlers[K]>>
type Message = Payload & { type: CollectionOperation }

function fromContent(type: string): type is keyof typeof contentHandlers {
  return Object.hasOwn(contentHandlers, type)
}

export function handlesCollectionMessage(message: unknown): message is Message {
  if (!message || typeof message !== 'object' || !('type' in message)) return false
  const { type } = message
  return typeof type === 'string' && (fromContent(type) || Object.hasOwn(pageHandlers, type))
}

export async function handleCollectionMessage(message: Message, sender: Sender) {
  const { type } = message
  if (fromContent(type)) return contentHandlers[type](await sourceTab(sender), message)
  if (sender.id !== browser.runtime.id || !sender.url?.startsWith(browser.runtime.getURL('/')))
    throw new Error('只接受扩展自身页面的操作。')
  return pageHandlers[type](message)
}

async function save(message: Payload) {
  const config = await settings()
  if (!config.activeConnectionId) throw new Error('请先加入信息库。')
  const target = await connection(config.activeConnectionId)
  const note = z
    .string()
    .max(1_048_576)
    .parse(message.note ?? '')
  const request_id = crypto.randomUUID()
  const key = crypto.randomUUID()
  let command: SubmitMaterial
  if (message.type === 'collection-save-draft') {
    const draft = z
      .object({
        text: z.string().min(1),
        url: z.string(),
        title: z.string(),
        captured_at: z.string(),
        method: z.enum(['selected-text', 'legacy-note-recovery']).optional(),
      })
      .parse(message.draft)
    httpURL(draft.url)

    const { url, title, captured_at, method, text } = draft
    command = {
      request_id,
      note,
      mode: 'fixed',
      storage_id: target.storageId,
      source: { scope: `browser-selection:${target.peerId}`, key, metadata: { url, title } },
      material: {
        url,
        title,
        captured_at,
        method: method ?? 'selected-text',
        coverage: ['用户主动保留的文字。'],
      },
      parts: [contentPart('body', 'text', text)],
    }
  } else {
    const { id, url, title } = await activeTab(message.tabId, message.expectedURL)
    const kind = z.enum(['page', 'selection', 'pdf', 'link']).parse(message.kind)
    if (kind === 'link') {
      const metadata = { url, title, saved_at: new Date().toISOString() }
      command = {
        request_id,
        note,
        mode: 'record',
        source: { scope: `browser-link:${target.peerId}`, key, metadata },
      }
    } else {
      const { material, parts } =
        kind === 'pdf' ? await fetchMaterial(url, true) : await getCapture(id, kind === 'selection')
      command = {
        request_id,
        note,
        mode: 'fixed',
        storage_id: target.storageId,
        source: { scope: `browser-save:${target.peerId}`, key, metadata: { url, title } },
        material,
        parts,
      }
    }
  }
  const id = await coordinate(() => queueSubmission(target.id, command))
  void wakeWork()
  return id
}
