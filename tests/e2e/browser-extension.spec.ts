import { expect, test } from './browser-extension-fixture'
import { access, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Block, HtmlResolver, MarkdownResolver } from '../../packages/core/dist/index.js'

test('Discourse imports retain each author, short replies, links and code', async ({
  context,
  page,
  extensionId,
}) => {
  await page.goto(`chrome-extension://${extensionId}/parser.html`)
  const worker = context.serviceWorkers()[0]!
  const html = `<!doctype html><html><head><meta name="generator" content="Discourse 2026.10"><title>Packaging discussion</title></head><body>
    <nav>Account settings and navigation</nav>
    <div class="crawler-post" id="post_1"><div class="crawler-post-meta"><span class="creator">Alice</span><time datetime="2025-01-20T03:10:17Z"></time></div><div class="post"><p>I have experience packaging software and would like to contribute while learning this language. Which existing community projects could use that experience?</p><pre><code>if ready:\n    contribute()\n</code></pre></div></div>
    <div class="crawler-post" id="post_2"><div class="crawler-post-meta"><span class="creator">Bob</span><time datetime="2025-02-07T16:15:12Z"></time></div><div class="post"><p>Try the <a href="/c/packaging/14">Packaging forum</a>.</p><blockquote><div class="crawler-post" id="post_99"><div class="post">Quoted text is not another post.</div></div></blockquote></div></div>
    <div class="crawler-post" id="post_3"><div class="crawler-post-meta"><span class="creator">Alice</span></div><div class="post"><p>Thanks!</p></div></div>
    <div class="crawler-post" id="post_4"><div class="post"><pre><code>    keep_indent()\n</code></pre></div></div>
    <div class="crawler-post" id="post_5"><div class="post"><blockquote><div class="crawler-post-meta"><span class="creator">Quoted author</span><time datetime="2020-01-01">old date</time><span itemprop="position">99</span></div></blockquote><p>A quoted author is not the author of this post.</p></div></div>
    <footer>Privacy policy</footer></body></html>`
  const parse = async (value: string) => {
    const result = await worker.evaluate(
      async (input) =>
        (globalThis as any).chrome.runtime.sendMessage({
          type: 'collection-parse-html',
          html: input,
          url: 'https://forum.example/t/packaging/1',
        }),
      value
    )
    const text = await new HtmlResolver(
      Block.parse({ id: -1, storage: null, resolver: 'core.html.v1', content: result.html })
    ).getText()
    return { ...result, text }
  }
  const result = await parse(html)
  expect(result.text).toContain('#1 · Alice · 2025-01-20T03:10:17Z')
  expect(result.text).toContain('#2 · Bob · 2025-02-07T16:15:12Z')
  expect(result.text).toContain('#3 · Alice\n\nThanks!')
  expect(result.text).toContain('Packaging forum (https://forum.example/c/packaging/14)')
  expect(result.text).toContain('if ready:\n    contribute()\n')
  expect(result.text).toContain('    keep_indent()\n')
  expect(result.text).toContain('#5\n\n')
  expect(result.text).not.toContain('#5 · Quoted author')
  expect(result.text).toContain('Quoted text is not another post.')
  expect(result.text).not.toContain('#99')
  expect(result.text).not.toContain('Account settings')
  expect(result.text).not.toContain('Privacy policy')
  const repeated = html.replace(
    '</body>',
    html.match(/<div class="crawler-post" id="post_3">.*?<\/div><\/div>/)![0] + '</body>'
  )
  expect((await parse(repeated)).text).toBe(result.text)
  const ordinary = await parse(
    html.replace('content="Discourse 2026.10"', 'content="Other software"')
  )
  expect(ordinary.text).not.toContain('#1 · Alice')
})

test('acquired structures retain read-only content, messages and embedded posts', async ({
  context,
  page,
  extensionId,
}) => {
  await page.goto(`chrome-extension://${extensionId}/parser.html`)
  const worker = context.serviceWorkers()[0]!
  const parse = (html: string, url: string) =>
    worker.evaluate(
      async (input) =>
        (globalThis as any).chrome.runtime.sendMessage({ type: 'collection-parse-html', ...input }),
      { html, url }
    )
  const notion = await parse(
    '<title>Guide</title><main class="notion-frame"><h1 contenteditable="false">Guide title</h1><div class="notion-page-content"><p contenteditable="false">Getting Started <a href="https://example.org/start">Start here</a></p><pre contenteditable="false">keep\n  indent</pre><p contenteditable="true">private draft</p></div></main>',
    'https://example.notion.site/guide'
  )
  expect(notion.html).toContain('Guide title')
  expect(notion.html).toContain('Getting Started')
  expect(notion.html).toContain('https://example.org/start')
  expect(notion.html).not.toContain('private draft')
  const messages = await parse(
    '<main><div data-message-id="first" data-message-author-role="user"><p>Short question?</p></div><div data-message-id="second" data-message-author-role="assistant"><pre><code>answer\n  code</code></pre></div></main>',
    'https://chatgpt.com/share/synthetic'
  )
  expect(messages.html).toContain('id="first"')
  expect(messages.html).toContain('<header>user</header>')
  expect(messages.html).toContain('<header>assistant</header>')
  expect(messages.html).toContain('answer\n  code')
  const shell = await parse(
    '<title>Shared conversation</title><nav>Home Sign in</nav><main></main><script>bootstrap()</script>',
    'https://chatgpt.com/share/unloaded'
  ).catch(() => null)
  expect(shell?.html).toBeUndefined()
  const embedded = JSON.stringify({
    '@type': 'ProfilePage',
    hasPart: [
      {
        '@type': 'DiscussionForumPosting',
        url: 'https://bsky.app/profile/a.test/post/one',
        author: { name: 'Alice' },
        datePublished: '2025-01-01T00:00:00Z',
        text: 'First post',
        sharedContent: {
          '@type': 'DiscussionForumPosting',
          url: 'https://bsky.app/profile/b.test/post/quoted',
          author: { name: 'Bob' },
          text: 'Quoted post',
        },
      },
      {
        '@type': 'DiscussionForumPosting',
        url: 'https://bsky.app/profile/a.test/post/two',
        author: { name: 'Alice' },
        text: 'Thanks!',
      },
    ],
  })
  const posts = await parse(
    `<script type="application/ld+json">${embedded}</script><script>throw new Error('must not execute')</script>`,
    'https://bsky.app/profile/a.test'
  )
  const facts = await page.evaluate((html) => {
    const d = new DOMParser().parseFromString(html, 'text/html')
    return {
      articles: d.body.querySelectorAll(':scope > article').length,
      quotes: d.querySelectorAll('blockquote article').length,
      text: d.body.textContent,
    }
  }, posts.html)
  expect(facts.articles).toBe(2)
  expect(facts.quotes).toBe(1)
  expect(facts.text).toContain('Alice')
  expect(facts.text).toContain('Bob')
  expect(facts.text).toContain('Thanks!')
  const media = await parse(
    '<article><h1>Media</h1><p>Saved transcript and its original media references.</p><video src="/video.mp4"><track src="/captions.vtt" label="English" srclang="en"></video><table><tr><td>Audio</td><td>Visual description</td></tr></table></article>',
    'https://example.org/guide'
  )
  expect(media.html).toContain('https://example.org/video.mp4')
  expect(media.html).toContain('https://example.org/captions.vtt')
  expect(media.html).toContain('<table>')
  const mediaText = await new HtmlResolver(
    Block.parse({ id: -1, storage: null, resolver: 'core.html.v1', content: media.html })
  ).getText()
  expect(mediaText).toContain('https://example.org/captions.vtt')

  const markdown = '# Title\n\n```html\n<node>& value\n  indent\n```\n[link](https://example.org)\n'
  expect(
    await new MarkdownResolver(
      Block.parse({ id: -1, storage: null, resolver: 'core.markdown.v1', content: markdown })
    ).getText()
  ).toBe(markdown)
})

test('built Chromium extension sizes its native toolbar popup and opens independent settings', async ({
  page,
  extensionId,
}, testInfo) => {
  const pageErrors: string[] = []
  const manifest = JSON.parse(
    await readFile(
      fileURLToPath(new URL('../../apps/webext/.output/chrome-mv3/manifest.json', import.meta.url)),
      'utf8'
    )
  )
  expect(manifest.host_permissions ?? []).toEqual([])
  expect(manifest.permissions).not.toContain('bookmarks')
  expect(manifest.permissions).not.toContain('history')
  expect(manifest.optional_permissions).toEqual(expect.arrayContaining(['bookmarks', 'history']))
  expect(manifest.permissions).not.toContain('sidePanel')
  expect(manifest).not.toHaveProperty('side_panel')
  expect(manifest).not.toHaveProperty('sidebar_action')
  for (const path of [
    'explain.html',
    'taking-note.html',
    'sidepanel.html',
    'content-scripts/content.js',
    'content-scripts/content.css',
  ])
    await expect(
      access(
        fileURLToPath(new URL('../../apps/webext/.output/chrome-mv3/' + path, import.meta.url))
      )
    ).rejects.toThrow()
  expect(manifest.action.default_icon).toEqual({
    16: 'toolbar/canvas-16.png',
    32: 'toolbar/canvas-32.png',
    48: 'toolbar/canvas-48.png',
  })
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto(`chrome-extension://${extensionId}/options.html`)
  await expect(page.getByRole('heading', { name: '信息库', exact: true })).toBeVisible()
  await expect(page.getByLabel('PostgREST 地址')).toBeVisible()
  await expect(page.getByRole('heading', { name: '扩展设置', exact: true })).toBeVisible()
  await expect(page.getByText('旧工具', { exact: true })).toHaveCount(0)
  await expect(page.getByText('展开旧服务设置', { exact: true })).toHaveCount(0)
  const oldMessages = await page.evaluate(async () => {
    const result = []
    for (const type of [
      'legacy-explain',
      'legacy-vector',
      'collection-legacy-tools',
      'collection-selection-draft',
      'get-tab-id',
    ]) {
      try {
        result.push(await (globalThis as any).chrome.runtime.sendMessage({ type, text: 'retired' }))
      } catch {
        result.push(null)
      }
    }
    return result
  })
  expect(oldMessages.every((result) => result == null)).toBe(true)
  await page.evaluate(() => (globalThis as any).chrome.action.openPopup())
  // A normal tab misses the browser's intrinsic popup sizing (the old width was 99px).
  const nativeLayout = () =>
    page.evaluate(() => {
      const popup = (globalThis as any).chrome.extension.getViews({ type: 'popup' })[0] as
        | Window
        | undefined
      if (!popup?.document.querySelector('.section')) return null
      const document = popup.document
      const buttons = [...document.querySelectorAll('button')]
      const save = buttons.find((button) => button.textContent?.trim() === '保存当前页')!
      const heading = document.querySelector('h1')!
      const settings = buttons.find((button) =>
        button.textContent?.includes('设置、导入与保存结果')
      )!
      settings.scrollIntoView({ block: 'end' })
      const settingsRect = settings.getBoundingClientRect()
      const settingsReachable = settingsRect.top >= 0 && settingsRect.bottom <= popup.innerHeight
      popup.scrollTo(0, 0)
      return {
        width: popup.innerWidth,
        horizontalOverflow: document.documentElement.scrollWidth > popup.innerWidth,
        headingHeight: heading.getBoundingClientRect().height,
        saveHeight: save.getBoundingClientRect().height,
        saveDisabled: save.disabled,
        saveVisible: save.getBoundingClientRect().bottom <= popup.innerHeight,
        settingsReachable,
      }
    })
  await expect.poll(nativeLayout).toEqual({
    width: expect.any(Number),
    horizontalOverflow: false,
    headingHeight: expect.any(Number),
    saveHeight: expect.any(Number),
    saveDisabled: true,
    saveVisible: true,
    settingsReachable: true,
  })
  const layout = (await nativeLayout())!
  expect(layout.width).toBeGreaterThanOrEqual(380)
  expect(layout.width).toBeLessThanOrEqual(400)
  expect(layout.headingHeight).toBeLessThan(30)
  expect(layout.saveHeight).toBeLessThan(48)
  await testInfo.attach('native-toolbar-layout', {
    body: JSON.stringify(layout, null, 2),
    contentType: 'application/json',
  })
  await page.evaluate(() => {
    for (const popup of (globalThis as any).chrome.extension.getViews({ type: 'popup' }))
      popup.close()
  })
  expect(
    await page.locator('.collection-page').evaluate((node) => node.clientWidth)
  ).toBeGreaterThan(700)
  // Supplemental content screenshot, not a screenshot of the native browser chrome.
  await page.setViewportSize({ width: layout.width, height: 600 })
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await expect(page.getByRole('heading', { name: '保存浏览中的材料' })).toBeVisible()
  await expect(page.getByRole('button', { name: '保存当前页', exact: true })).toBeDisabled()
  await page.screenshot({ path: testInfo.outputPath('popup-content-at-native-size.png') })
  await expect(page.getByText('旧工具', { exact: true })).toHaveCount(0)
  expect(pageErrors).toEqual([])
})

test('local data survives an identity transfer and a relocated fixed-identity upgrade', async ({
  restartContext,
}) => {
  const connectionId = crypto.randomUUID()
  const requestId = crypto.randomUUID()
  const importId = crypto.randomUUID()
  const data = {
    format: 'inkcre-webext-local-v1',
    settings: {
      profileId: crypto.randomUUID(),
      activeConnectionId: connectionId,
      paused: true,
      origins: [],
      excluded: ['https://private.test'],
    },
    connections: [
      {
        id: connectionId,
        peerId: crypto.randomUUID(),
        name: '迁移测试',
        url: 'https://transfer.invalid/rest',
        secret: 'synthetic-transfer-secret-at-least-32-bytes',
        storageId: -4,
      },
    ],
    outbox: [
      {
        id: requestId,
        connectionId,
        importId,
        createdAt: 123,
        automatic: true,
        url: 'https://source.test/document.pdf',
        state: 'pending',
        command: {
          request_id: requestId,
          mode: 'fixed',
          source: { scope: 'transfer-test', key: requestId, metadata: {} },
          material: {
            url: 'https://source.test/document.pdf',
            title: 'PDF',
            captured_at: new Date().toISOString(),
            method: 'online-pdf',
            coverage: [],
          },
          storage_id: -4,
          parts: [{ role: 'pdf', base64: 'JVBERi0xLjcK' }],
        },
      },
    ],
    imports: [
      {
        id: importId,
        connectionId,
        kind: 'bookmarks',
        scope: 'transfer-test',
        state: 'paused',
        fetchContent: true,
        remaining: [
          {
            key: '1',
            url: 'https://source.test/document.pdf',
            title: 'PDF',
            metadata: {},
            recordAccepted: true,
          },
        ],
        failures: [],
        counts: { total: 1, records: 1, content: 0, existing: 0 },
        stage: 'content-wait',
        requestId,
      },
    ],
    legacy: [['llmProviders', [{ name: '封存测试', secret: 'synthetic-old-value' }]]],
  }
  async function open(context: Awaited<ReturnType<typeof restartContext>>) {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
    const id = new URL(worker.url()).hostname
    const page = await context.newPage()
    await page.goto(`chrome-extension://${id}/options.html`)
    await expect(page.getByRole('heading', { name: '信息库', exact: true })).toBeVisible()
    await page.getByText('本机数据迁移', { exact: true }).click()
    return { page, id }
  }
  async function restore(page: Awaited<ReturnType<typeof open>>['page'], value: unknown) {
    await page.getByLabel('本机数据文件').setInputFiles({
      name: 'local.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(value)),
    })
  }
  async function exported(page: Awaited<ReturnType<typeof open>>['page']) {
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出本机数据', exact: true }).click()
    const file = await (await download).path()
    return JSON.parse(await readFile(file!, 'utf8'))
  }
  const previous = await open(await restartContext({ legacyIdentity: true }))
  await restore(previous.page, { ...data, connections: [] })
  await expect(previous.page.getByRole('alert')).toContainText('缺少')
  await restore(previous.page, data)
  await expect(previous.page.getByRole('status')).toContainText('数据已迁入')
  const saved = await exported(previous.page)
  expect(saved).toEqual(data)
  const current = await open(await restartContext({ legacyIdentity: false }))
  expect(current.id).not.toBe(previous.id)
  await restore(current.page, saved)
  await expect(current.page.getByRole('status')).toContainText('数据已迁入')
  await restore(current.page, {
    ...saved,
    connections: saved.connections.map((entry: any) => ({ ...entry, name: '不能覆盖' })),
  })
  await expect(current.page.getByRole('alert')).toContainText('仅能迁入空')
  expect(await exported(current.page)).toEqual(saved)
  const installedVersion: string = await current.page.evaluate(
    () => (globalThis as any).chrome.runtime.getManifest().version
  )
  const nextVersion = installedVersion.replace(/\d+$/, (patch) => String(Number(patch) + 1))
  const upgraded = await open(await restartContext({ version: nextVersion, relocate: true }))
  expect(upgraded.id).toBe(current.id)
  await expect(
    upgraded.page.getByText(`InKCre / WebExt ${nextVersion}`, { exact: true })
  ).toBeVisible()
  expect(await exported(upgraded.page)).toEqual(saved)
})

test('settings preserve the WebExt card style across desktop, narrow and dark layouts', async ({
  page,
  extensionId,
}, testInfo) => {
  await page.goto(`chrome-extension://${extensionId}/options.html`)
  await expect(page.getByRole('heading', { name: '自动采集', exact: true })).toBeVisible()
  const nameId = await page.getByLabel('信息库名称').getAttribute('id')
  await expect(page.locator(`[id="${nameId}"]`)).toHaveCount(1)
  for (const variant of [
    { name: 'desktop', width: 1280, colorScheme: 'light' as const },
    { name: 'narrow', width: 390, colorScheme: 'light' as const },
    { name: 'dark', width: 1280, colorScheme: 'dark' as const },
  ]) {
    await page.setViewportSize({ width: variant.width, height: 900 })
    await page.emulateMedia({ colorScheme: variant.colorScheme })
    await expect
      .poll(() =>
        page.locator('.settings-header img').evaluate(async (img: HTMLImageElement) => {
          const svg = await (await fetch(img.currentSrc)).text()
          return { white: svg.includes('#FFFFFF'), black: svg.includes('#000000') }
        })
      )
      .toEqual(
        variant.colorScheme === 'dark'
          ? { white: true, black: false }
          : { white: false, black: true }
      )
    await expect(page.getByLabel('PostgREST 地址')).toBeVisible()
    const layout = await page.evaluate(() => {
      const card = document.querySelector('section[aria-labelledby="connection-heading"]')!
      const input = card.querySelector('input')!
      const primary = card.querySelector('button[type="submit"]')!
      const toggle = document.querySelector('[role="switch"]')!
      const toggleRect = toggle.getBoundingClientRect()
      return {
        overflow: document.documentElement.scrollWidth > innerWidth,
        cardBackground: getComputedStyle(card).backgroundColor,
        inputBackground: getComputedStyle(input.parentElement!).backgroundColor,
        cardBorder: getComputedStyle(card).borderTopWidth,
        radius: getComputedStyle(card).borderRadius,
        primary: getComputedStyle(primary).backgroundColor,
        toggleWidth: toggleRect.width,
        toggleHeight: toggleRect.height,
      }
    })
    expect(layout.overflow).toBe(false)
    expect(layout.cardBackground).not.toBe(layout.inputBackground)
    expect(layout.cardBorder).toBe('1px')
    expect(layout.radius).toBe('0px')
    expect(layout.primary).toBe('rgb(20, 184, 166)')
    // ON/OFF font metrics differ across platforms; allow two pixels around 64px.
    expect(layout.toggleWidth).toBeLessThanOrEqual(66)
    expect(layout.toggleHeight).toBeLessThanOrEqual(24)
    await page.screenshot({
      path: testInfo.outputPath(`settings-${variant.name}.png`),
      fullPage: true,
    })
  }
  const pause = page.getByRole('switch', { name: '暂停自动采集', exact: true })
  await expect(pause).toHaveAttribute('aria-checked', 'false')
  await expect(pause.locator('[aria-hidden="false"]')).toHaveText('OFF')
  await pause.focus()
  await page.keyboard.press('Space')
  await expect(pause).toHaveAttribute('aria-checked', 'true')
  await expect(pause.locator('[aria-hidden="false"]')).toHaveText('ON')
  await page.reload()
  await expect(pause).toHaveAttribute('aria-checked', 'true')
  await pause.click()
  await expect(pause).toHaveAttribute('aria-checked', 'false')

  const secret = page.getByLabel('数据库 JWT 密钥')
  const syntheticSecret = 'synthetic-password-visibility-check-only'
  await secret.fill(syntheticSecret)
  await expect(secret).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: '显示密码', exact: true }).focus()
  await page.keyboard.press('Space')
  await expect(secret).toHaveAttribute('type', 'text')
  await expect(secret).toHaveValue(syntheticSecret)
  await secret.evaluate((input: HTMLInputElement) => {
    document.addEventListener(
      'copy',
      (event) => {
        event.preventDefault()
        input.dataset.copyTriggered = 'true'
      },
      { once: true }
    )
    input.focus()
    input.select()
  })
  await page.keyboard.press('ControlOrMeta+C')
  await expect(secret).toHaveAttribute('data-copy-triggered', 'true')
  await page.screenshot({ path: testInfo.outputPath('password-visible.png'), fullPage: true })
  await page.getByRole('button', { name: '隐藏密码', exact: true }).click()
  await expect(secret).toHaveAttribute('type', 'password')
  await expect(secret).toHaveValue(syntheticSecret)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('status')).toHaveCount(0)

  await page.evaluate(async () => {
    const api = (globalThis as any).chrome.runtime
    const { value } = await api.sendMessage({ type: 'collection-status' })
    await api.sendMessage({
      type: 'collection-settings',
      settings: { ...value.config, excluded: ['https://private.example'] },
    })
  })
  await page.reload()
  await page.getByText('排除页面或站点', { exact: true }).click()
  const exclusions = page.getByLabel('排除规则', { exact: true })
  await expect(exclusions).toHaveValue('https://private.example')
  await exclusions.fill('https://private.example\nhttps://additional.example')
  // Cross a status refresh without replacing the owner's unsaved draft.
  await page.waitForTimeout(3200)
  await expect(exclusions).toHaveValue('https://private.example\nhttps://additional.example')
  await page.getByRole('button', { name: '保存排除规则', exact: true }).click()
  await page.reload()
  await page.getByText('排除页面或站点', { exact: true }).click()
  await expect(exclusions).toHaveValue('https://private.example\nhttps://additional.example')
})

test('legacy configuration and pending notes survive the private-storage migration', async ({
  page,
  extensionId,
  restartContext,
}) => {
  await page.goto(`chrome-extension://${extensionId}/options.html`)
  await expect(page.getByRole('heading', { name: '自动采集', exact: true })).toBeVisible()
  const legacy = {
    inkcre_app_config: JSON.stringify({
      INKCRE_PGREST_URL: 'http://127.0.0.1:9',
      INKCRE_JWT_SECRET: 'test-only-secret-at-least-thirty-two-bytes',
    }),
    llmProviders: JSON.stringify([
      {
        id: 'old-provider',
        name: '原来的模型',
        type: 'openai',
        apiKey: 'test-only-key',
        models: ['old-model'],
      },
    ]),
    tasks: JSON.stringify([
      {
        id: 'old-note',
        type: 'taking-note',
        state: 'pending',
        parameters: { text: '尚未发送的旧摘录', url: 'https://source.test/old' },
      },
    ]),
    stopwords: JSON.stringify(['原有偏好']),
  }
  await page.evaluate(async (value) => {
    await (globalThis as any).chrome.storage.local.set(value)
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('inkcre-webext-collection')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('legacy', 'readwrite')
        tx.objectStore('legacy').clear()
        // Represent an upgrade interrupted after copying one protected key.
        tx.objectStore('legacy').put(value.inkcre_app_config, 'inkcre_app_config')
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
      }
    })
  }, legacy)
  const restored = await restartContext()
  const options = await restored.newPage()
  await options.goto(`chrome-extension://${extensionId}/options.html`)
  const status = await options.evaluate(() =>
    (globalThis as any).chrome.runtime.sendMessage({ type: 'collection-status' })
  )
  expect(status.ok).toBe(true)
  expect(status.value.connections).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: '127.0.0.1:9', url: 'http://127.0.0.1:9' }),
    ])
  )
  expect(status.value.legacyTasks).toEqual([
    { id: 'old-note', state: 'pending', text: '尚未发送的旧摘录', url: 'https://source.test/old' },
  ])
  const stored = await options.evaluate(async () => {
    const local = await (globalThis as any).chrome.storage.local.get(null)
    const privateValues = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const request = indexedDB.open('inkcre-webext-collection')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('legacy')
        const result: Record<string, unknown> = {}
        for (const key of ['inkcre_app_config', 'llmProviders', 'tasks']) {
          const read = tx.objectStore('legacy').get(key)
          read.onsuccess = () => {
            result[key] = read.result
          }
        }
        tx.oncomplete = () => {
          db.close()
          resolve(result)
        }
      }
    })
    return { local, privateValues }
  })
  expect(stored.privateValues).toEqual({
    inkcre_app_config: legacy.inkcre_app_config,
    llmProviders: legacy.llmProviders,
    tasks: legacy.tasks,
  })
  expect(stored.local).toMatchObject({ stopwords: legacy.stopwords })
  for (const key of ['inkcre_app_config', 'llmProviders', 'tasks'])
    expect(stored.local).not.toHaveProperty(key)
})

test('a failed save stays retryable after 100 newer confirmations', async ({
  page,
  extensionId,
}) => {
  await page.goto(`chrome-extension://${extensionId}/options.html`)
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'collection-status' }))
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('inkcre-webext-collection')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('outbox', 'readwrite')
          const connectionId = crypto.randomUUID()
          const store = tx.objectStore('outbox')
          for (let index = 0; index <= 101; index++) {
            const id = crypto.randomUUID()
            store.put(
              {
                id,
                connectionId,
                createdAt: index,
                automatic: false,
                url: `https://source.test/save-${index}`,
                state: index === 0 ? 'blocked' : 'confirmed',
                error: index === 0 ? '测试连接暂不可用' : undefined,
              },
              id
            )
          }
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onabort = () => {
            db.close()
            reject(tx.error)
          }
        }
      })
  )
  await page.reload()
  const delivery = page.getByRole('region', { name: '最近保存与待发送' })
  const failed = delivery.getByRole('article').filter({ hasText: 'https://source.test/save-0' })
  await expect(failed.getByRole('button', { name: '重试' })).toBeVisible()
  await expect(delivery.getByRole('article')).toHaveCount(101)
  await expect(delivery.getByRole('article').first()).toContainText('https://source.test/save-101')
  await expect(delivery.getByRole('article').last()).toContainText('https://source.test/save-0')
})

test('named connections migrate atomically and survive reload and cross-page switching', async ({
  context,
  extensionId,
  restartContext,
}) => {
  const first = { id: crypto.randomUUID(), peerId: crypto.randomUUID(), name: '个人' }
  const second = { id: crypto.randomUUID(), peerId: crypto.randomUUID(), name: '工作' }
  const secret = 'synthetic-migration-secret-not-for-real-use'
  const previous = {
    activeConnectionId: second.id,
    connections: [first, second].map((item, index) => ({
      id: item.id,
      name: item.name,
      config: {
        INKCRE_PGREST_URL: `https://database-${index}.example`,
        INKCRE_JWT_SECRET: secret,
        INKCRE_PEER_ID: item.peerId,
      },
    })),
  }
  const initial = await context.newPage()
  await initial.goto(`chrome-extension://${extensionId}/options.html`)
  await expect(initial.getByRole('heading', { name: '信息库', exact: true })).toBeVisible()
  const [worker] = context.serviceWorkers()
  await worker.evaluate(async (previous) => {
    const chrome = (globalThis as any).chrome
    await chrome.storage.local.set({
      inkcre_app_config: JSON.stringify(previous),
      inkcreApi: 'https://legacy-api.example',
      inkcreApiConnections: JSON.stringify({
        connections: [{ name: '旧 API', url: 'https://legacy-api.example' }],
      }),
    })
  }, previous)
  const restarted = await restartContext()
  const page = await restarted.newPage()
  await page.goto(`chrome-extension://${extensionId}/options.html`)
  await expect(page.getByRole('combobox', { name: '当前信息库' })).toHaveText('工作')
  await expect(page.getByLabel('本 Peer ID')).toHaveText(second.peerId)
  const other = await restarted.newPage()
  await other.goto(`chrome-extension://${extensionId}/options.html`)
  await expect(other.getByLabel('本 Peer ID')).toHaveText(second.peerId)
  // Exercise local connection persistence without requiring a native host-permission prompt.
  const added = await page.evaluate(
    async (secret) =>
      (globalThis as any).chrome.runtime.sendMessage({
        type: 'collection-connect',
        connection: { name: '新增', url: 'https://new-database.example', secret, storageId: -4 },
      }),
    secret
  )
  expect(added.ok).toBe(true)
  await expect(other.getByRole('combobox', { name: '当前信息库' })).toHaveText('新增')
  await page.getByRole('combobox', { name: '当前信息库' }).click()
  await page.getByRole('option', { name: /^个人/ }).click()
  await expect(other.getByLabel('本 Peer ID')).toHaveText(first.peerId)
  await other.reload()
  await expect(other.getByRole('combobox', { name: '当前信息库' })).toHaveText('个人')
  const again = await restartContext()
  const restored = await again.newPage()
  await restored.goto(`chrome-extension://${extensionId}/options.html`)
  await expect(restored.getByLabel('本 Peer ID')).toHaveText(first.peerId)
  const status = await restored.evaluate(
    async () =>
      (await (globalThis as any).chrome.runtime.sendMessage({ type: 'collection-status' })).value
  )
  expect(status.connections).toHaveLength(3)
  expect(status.connections).toEqual(
    expect.arrayContaining([expect.objectContaining(first), expect.objectContaining(second)])
  )
  const legacyUrl = await restored.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('inkcre-webext-collection')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('legacy')
          const value = tx.objectStore('legacy').get('inkcreApi')
          value.onsuccess = () => resolve(value.result)
          tx.oncomplete = () => db.close()
        }
      })
  )
  expect(legacyUrl).toBe('https://legacy-api.example')
})

test.describe('automatic script registration', () => {
  test.use({ collectionPermissions: true })

  test('repairs a stale definition after restart and keeps the same registration when paused', async ({
    page,
    extensionId,
    restartContext,
  }) => {
    const options = `chrome-extension://${extensionId}/options.html`
    const origin = 'http://127.0.0.1:38921'
    await page.goto(options)
    async function configure(currentPage: typeof page, paused: boolean, origins = [origin]) {
      const response = await currentPage.evaluate(
        async (value) => {
          const api = (globalThis as any).chrome
          const status = await api.runtime.sendMessage({ type: 'collection-status' })
          return api.runtime.sendMessage({
            type: 'collection-settings',
            settings: { ...status.value.config, origins: value.origins, paused: value.paused },
          })
        },
        { origins, paused }
      )
      expect(response.ok, JSON.stringify(response)).toBe(true)
    }
    await configure(page, false)
    await page.evaluate(async () => {
      const api = (globalThis as any).chrome.scripting
      const id = 'inkcre-auto-collection'
      await api.unregisterContentScripts({ ids: [id] })
      await api.registerContentScripts([
        {
          id,
          js: ['content-scripts/collection.js'],
          matches: ['http://127.0.0.1/*'],
          runAt: 'document_start',
        },
      ])
    })

    const restarted = await restartContext()
    const settings = await restarted.newPage()
    await settings.goto(options)
    await expect
      .poll(() =>
        settings.evaluate(async () => {
          const api = (globalThis as any).chrome.scripting
          const [script] = await api.getRegisteredContentScripts({
            ids: ['inkcre-auto-collection'],
          })
          return script?.runAt
        })
      )
      .toBe('document_idle')

    const worker = restarted.serviceWorkers()[0]!
    await worker.evaluate(() => {
      const runtime = globalThis as any
      runtime.fixtureScriptChanges = []
      for (const method of ['registerContentScripts', 'unregisterContentScripts']) {
        const api = runtime.chrome.scripting
        const native = api[method].bind(api)
        api[method] = (...args: unknown[]) => {
          runtime.fixtureScriptChanges.push(method)
          return native(...args)
        }
      }
    })
    await Promise.all([configure(settings, true), configure(settings, false)])
    expect(await worker.evaluate(() => (globalThis as any).fixtureScriptChanges)).toEqual([])
    await configure(settings, false, [])
    expect(await worker.evaluate(() => (globalThis as any).fixtureScriptChanges)).toEqual([
      'unregisterContentScripts',
    ])
  })
})
