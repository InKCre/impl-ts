import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { SignJWT } from 'jose'

export function registerGitHubNativeTests(): void {
  test('GitHub MF reads three stored record types and current relationships through its real Host', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const postgrestUrl = process.env.INKCRE_E2E_POSTGREST_URL!
    const registryOrigin = process.env.INKCRE_E2E_REGISTRY_ORIGIN
    const jwtSecret = process.env.INKCRE_E2E_JWT_SECRET!
    const peerId = crypto.randomUUID()
    const producer = JSON.parse(
      await readFile(new URL('../../extensions/github/package.json', import.meta.url), 'utf8')
    )
    const version: string = producer.version
    const authorization = await new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .setIssuer('inkcre-peer')
      .setAudience('inkcre-api')
      .sign(new TextEncoder().encode(jwtSecret))
    const headers = { Authorization: `Bearer ${authorization}`, 'Content-Type': 'application/json' }
    const publishingRepository = 'https://github.com/InKCre/impl-ts'
    const assetOrigin = registryOrigin ?? 'https://web-reader-assets.inkcre.test'
    const assetBase = `${assetOrigin}/extensions/inkcre/github/${version}/module-federation/`
    const releasePath = `/v2/extensions/inkcre/github/distributions/module_federation/releases/${version}`
    const registryResponses = new Set<string>()
    if (registryOrigin) {
      page.on('response', (response) => {
        const url = new URL(response.url())
        if (url.origin === registryOrigin && response.ok()) registryResponses.add(url.pathname)
      })
    }
    const cors = { 'Access-Control-Allow-Origin': '*' }
    const blockReads: string[] = []
    let leaseRenewals = 0
    let jobScans = 0
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname.endsWith('/blocks') && request.method() === 'GET') {
        const filter = url.searchParams.get('id')
        if (filter) blockReads.push(filter)
      }
      if (url.pathname.endsWith('/rpc/renew_peer_lease')) leaseRenewals++
      if (url.pathname.endsWith('/jobs') && url.searchParams.get('status') === 'eq.pending')
        jobScans++
    })
    let githubApiCalls = 0
    const sibling = Promise.withResolvers<void>()
    let siblingPending = false
    let remoteEntryPending = false
    let remoteEntryGate: Promise<void> | undefined
    let releaseRemoteEntry: (() => void) | undefined
    function holdRemoteEntry() {
      remoteEntryGate = new Promise<void>((resolve) => {
        releaseRemoteEntry = resolve
      })
    }
    let defaultRegistryCalls = 0
    await page.route('https://registry.inkcre.dev/**', async (route) => {
      defaultRegistryCalls++
      await route.abort()
    })
    await page.route('https://api.github.com/**', async (route) => {
      const { pathname } = new URL(route.request().url())
      const officialReleases = '/repos/InKCre/impl-ts/releases'
      const tag = `inkcre-ext/inkcre/github/module_federation/v${version}`
      if (!registryOrigin) {
        const body = JSON.stringify({
          schema_version: 1,
          source_path: 'extensions/github',
          ...producer.inkcre.module_federation,
          manifest_url: `${assetBase}mf-manifest.json`,
        })
        const release = { tag_name: tag, draft: false, body: `<!-- inkcre-release\n${body}\n-->` }
        if (pathname === officialReleases) {
          await route.fulfill({
            headers: cors,
            json: [
              { ...release, tag_name: 'inkcre-ext/inkcre/github/module_federation/v999.0.0-rc.1' },
              release,
            ],
          })
          return
        }
        if (pathname === `${officialReleases}/tags/${encodeURIComponent(tag)}`) {
          await route.fulfill({ headers: cors, json: release })
          return
        }
      }
      githubApiCalls++
      await route.abort()
    })
    if (!registryOrigin) {
      await page.route(`${assetBase}**`, async (route) => {
        const relative = new URL(route.request().url()).pathname.split('/module-federation/')[1]
        if (remoteEntryGate && relative === 'remoteEntry.js') {
          remoteEntryPending = true
          await remoteEntryGate
        }
        const file = fileURLToPath(
          new URL(`../../extensions/github/dist/web/${relative}`, import.meta.url)
        )
        let body = await readFile(file)
        if (relative === 'mf-manifest.json') {
          const manifest = JSON.parse(body.toString())
          manifest.metaData.publicPath = 'auto'
          body = Buffer.from(JSON.stringify(manifest))
        }
        const contentType = relative.endsWith('.js')
          ? 'application/javascript'
          : relative.endsWith('.css')
            ? 'text/css'
            : 'application/json'
        await route.fulfill({ headers: cors, contentType, body })
      })
    }
    await page.addInitScript(
      ({ postgrestUrl, jwtSecret, peerId }) => {
        const previous = JSON.parse(localStorage.getItem('inkcre_app_config') ?? '{}')
        if (previous.INKCRE_PEER_ID === peerId) return
        localStorage.setItem(
          'inkcre_app_config',
          JSON.stringify({
            INKCRE_PGREST_URL: postgrestUrl,
            INKCRE_JWT_SECRET: jwtSecret,
            INKCRE_PEER_ID: peerId,
            peer_lease_renew_interval_seconds: 30,
          })
        )
      },
      { postgrestUrl, jwtSecret, peerId }
    )
    const createdBlocks: { id: number }[] = []
    const createdRelations: number[] = []
    async function createBlock(resolver: string, content: unknown): Promise<number> {
      const response = await fetch(`${postgrestUrl}blocks`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({ resolver, content: JSON.stringify(content), storage: null }),
      })
      expect(response.status, await response.clone().text()).toBe(201)
      const [block] = await response.json()
      createdBlocks.push(block)
      return block.id
    }
    async function relate(from: number, to: number, content: string): Promise<number> {
      const response = await fetch(`${postgrestUrl}relations`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({ from_: from, to_: to, content }),
      })
      expect(response.status, await response.clone().text()).toBe(201)
      const [relation] = await response.json()
      createdRelations.push(relation.id)
      return relation.id
    }
    let configuredRegistry = false
    try {
      if (registryOrigin) {
        const response = await fetch(`${postgrestUrl}configs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            key: 'extension.registry',
            schema: 'extension.registry.config.v1',
            value: { extension_registry_url: registryOrigin },
          }),
        })
        expect(response.status, await response.text()).toBe(201)
        configuredRegistry = true
      }
      const user = await createBlock('extensions.github.account.v1', {
        node_id: 'FixtureUser',
        kind: 'user',
        login: 'fixture-user',
        name: 'Fixture Reader',
        url: 'https://example.invalid/fixture-user',
        avatar_url: null,
      })
      const organization = await createBlock('extensions.github.account.v1', {
        node_id: 'FixtureOrg',
        kind: 'organization',
        login: 'fixture-org',
        name: null,
        url: 'javascript:alert(1)',
        avatar_url: 'data:text/html,unsafe',
      })
      const repository = await createBlock('extensions.github.repository.v1', {
        node_id: 'FixtureRepo',
        name_with_owner: 'fixture-org/demo',
        description: '<script>unsafe()</script> Stored repository description',
        url: 'https://example.invalid/fixture-org/demo',
        homepage_url: 'https://user:secret@example.invalid/',
        primary_language: 'Python',
        topics: ['fixture', 'reader'],
        is_private: true,
        is_archived: true,
      })
      const list = await createBlock('extensions.github.list.v1', {
        node_id: 'FixtureList',
        name: 'Fixture Favorites',
        description: 'Current stored membership',
        slug: 'fixture-favorites',
        is_private: false,
      })
      const invalid = await createBlock('extensions.github.list.v1', {
        node_id: 'InvalidList',
        name: 'Invalid',
        slug: 'invalid',
        is_private: false,
        invented_membership: [repository],
      })
      await relate(user, repository, 'stars')
      await relate(user, list, 'owns')
      await relate(organization, repository, 'owns')
      const membership = await relate(list, repository, 'contains')
      async function githubSelections() {
        const response = await fetch(
          `${postgrestUrl}extensions?name=eq.inkcre%2Fgithub&select=installations`,
          {
            headers,
          }
        )
        expect(response.ok).toBe(true)
        const [row] = await response.json()
        const { [peerId]: current, ...others } = row?.installations ?? {}
        return { current, others }
      }

      const beforeReaderInstall = await githubSelections()
      const semanticEndpoint = `${process.env.INKCRE_E2E_CORE_URL}semantic-retrieval`
      const semanticBlocks = createdBlocks.filter(({ id }) => id !== invalid)
      await page.route(semanticEndpoint, (route) =>
        route.fulfill({
          json: {
            profile: 1,
            metric: 'cosine',
            matches: semanticBlocks.map((entity) => ({ type: 'block', entity, score: 0.8 })),
          },
        })
      )
      await page.goto('/info-base/list?mode=semantic&q=github')
      for (const { id } of semanticBlocks) {
        await expect(page.getByText(`block:${id}`, { exact: true })).toBeVisible()
      }
      const listRecovery = page.locator('.info-base-list-view .web-reader-recovery')
      const install = { name: 'Install and enable', exact: true }
      await expect(listRecovery.getByRole('button', install)).toBeEnabled()
      await expect(listRecovery).toHaveCount(1)
      await page.unroute(semanticEndpoint)

      const graph = page.locator('.graph-view')
      const graphRecovery = graph.locator('.web-reader-recovery')
      const graphPath = `/info-base/graph?focal_block=${list}`
      const graphPreviews = [
        [list, 'Fixture Favorites'],
        [repository, 'fixture-org/demo'],
        [user, 'Fixture Reader'],
      ] as const
      const graphEntry = (id: number) =>
        graph.getByRole('button', { name: `Explore entry #${id}`, exact: true })
      await page.goto(graphPath)
      for (const [id] of graphPreviews) await expect(graphEntry(id)).toBeInViewport({ ratio: 0.99 })
      await expect(graphRecovery.getByRole('button', install)).toBeEnabled()
      await expect(graphRecovery).toHaveCount(1)
      await expect(graph).not.toContainText('Preview unavailable')

      const contentPath = `/info-base/graph/blocks/${list}/content`
      await page.goto(contentPath)
      const readerPopup = page.locator('.solved-content-popup')
      await expect(readerPopup.getByText(`inkcre/github · v${version}`)).toBeVisible()
      await expect(page.locator('.web-reader-recovery')).toHaveCount(1)
      const source = registryOrigin ?? publishingRepository
      await expect(
        readerPopup.getByRole('link', { name: source.replace(/^https?:\/\//, '') })
      ).toHaveAttribute('href', source)
      await readerPopup.getByRole('button', install).click()
      await expect(readerPopup.getByRole('heading', { name: 'Fixture Favorites' })).toBeVisible()
      for (const [id, title] of graphPreviews) {
        await expect(
          graph.locator(`.vue-flow__node[data-id="${id}"] .github-content--compact`)
        ).toContainText(title)
      }
      await expect(graphRecovery).toHaveCount(0)

      await expect(page).toHaveURL(new RegExp(`${contentPath}$`))
      const afterReaderInstall = await githubSelections()
      expect(afterReaderInstall.current).toMatchObject({
        distribution: 'module_federation',
        version,
        enabled: true,
        source_repository: registryOrigin ? null : publishingRepository,
      })
      expect(afterReaderInstall.others).toEqual(beforeReaderInstall.others)

      await page.goto('/extensions')
      const card = page.getByRole('article', {
        name: registryOrigin ? 'GitHub' : 'inkcre/github',
        exact: true,
      })
      const row = card.locator('.extension-card__peer-row').filter({ hasText: 'This browser' })
      await expect(row.getByText(`Running ${version}`, { exact: true })).toBeVisible()
      if (!registryOrigin) holdRemoteEntry()
      await page.goto(graphPath, { waitUntil: 'domcontentloaded' })
      if (!registryOrigin) {
        await expect.poll(() => remoteEntryPending).toBe(true)
        await expect(graphEntry(list)).toBeVisible()
        await expect(graphRecovery).toHaveCount(0)
        await expect(graph).not.toContainText(/Unknown resolver ID|Preview unavailable/)
        releaseRemoteEntry?.()
      }
      for (const [id, title] of graphPreviews) {
        await expect(graphEntry(id).locator('.github-content--compact')).toContainText(title)
        await expect(graphEntry(id)).toBeInViewport({ ratio: 0.99 })
      }
      await expect
        .poll(
          () =>
            graph.locator('.vue-flow__node .block-node').evaluateAll((cards) => {
              const boxes = cards.map((card) => card.getBoundingClientRect())
              return boxes.some((box, index) =>
                boxes
                  .slice(index + 1)
                  .some(
                    (other) =>
                      box.left < other.right &&
                      other.left < box.right &&
                      box.top < other.bottom &&
                      other.top < box.bottom
                  )
              )
            }),
          { message: 'Graph nodes should not overlap in the default layout' }
        )
        .toBe(false)
      for (const [id, title] of [
        [user, 'Fixture Reader'],
        [organization, '@fixture-org'],
        [repository, 'fixture-org/demo'],
        [list, 'Fixture Favorites'],
      ] as const) {
        blockReads.length = 0
        if (!registryOrigin && id === user) {
          holdRemoteEntry()
          // Add an unrelated selection that stalls until the GitHub view is visible.
          await page.route(`${postgrestUrl}extensions?*`, async (route) => {
            const params = new URL(route.request().url()).searchParams
            if (params.get('name') === 'eq.fixture/slow') {
              siblingPending = true
              await sibling.promise
              await route.fulfill({ headers: cors, json: [] })
            } else if (params.has('installations')) {
              const response = await route.fetch()
              const rows = await response.json()
              await route.fulfill({
                response,
                json: [...rows, { ...rows[0], name: 'fixture/slow' }],
              })
            } else await route.continue()
          })
        }
        await page.goto(`/info-base/list/blocks/${id}/content`, { waitUntil: 'domcontentloaded' })
        if (!registryOrigin && id === user) {
          const popup = page.locator('.solved-content-popup')
          await expect(popup.getByRole('status', { name: 'Loading extension…' })).toBeVisible()
          await expect(popup.getByRole('button', { name: 'Refresh' })).toBeDisabled()
          await expect(popup).not.toContainText('Unknown resolver ID')
          releaseRemoteEntry?.()
        }
        await expect(
          page
            .locator('.github-content:not(.github-content--compact)')
            .getByRole('heading', { name: title, exact: true })
        ).toBeVisible()
        if (id === user) {
          if (!registryOrigin) {
            expect(siblingPending).toBe(true)
            sibling.resolve()
            await page.unroute(`${postgrestUrl}extensions?*`)
          }
          // Stars and lists share one lookup, even though both Lists and Owned use "owns".
          expect(blockReads).toEqual([`eq.${user}`, `in.(${repository},${list})`])
        }
      }
      const content = page.locator('.github-content:not(.github-content--compact)')
      await expect(
        content.getByRole('button', { name: /^fixture-org\/demo(?:\s|$)/ })
      ).toBeVisible()
      await content.getByRole('button', { name: /^fixture-org\/demo(?:\s|$)/ }).click()
      await expect(page).toHaveURL(new RegExp(`/blocks/${repository}/content`))
      await expect(content).toContainText('Private')
      await expect(content).toContainText('Archived')
      await expect(content).toContainText('Python')
      await expect(content.getByRole('link', { name: 'Homepage', exact: true })).toHaveCount(0)
      await expect(content).toContainText('<script>unsafe()</script> Stored repository description')
      expect(await page.locator('.github-content script').count()).toBe(0)
      await page.goto(`/info-base/list/blocks/${organization}/content`)
      await expect(content).toContainText('GitHub organization')
      await expect(
        content.getByRole('link', { name: 'View GitHub profile', exact: true })
      ).toHaveCount(0)
      await expect(content.locator('img')).toHaveCount(0)
      await page.goto(`/info-base/list/blocks/${list}/content`)
      await expect(
        content.getByRole('button', { name: /^fixture-org\/demo(?:\s|$)/ })
      ).toBeVisible()
      const focalBefore = await (
        await fetch(`${postgrestUrl}blocks?select=updated_at&id=eq.${list}`, { headers })
      ).json()
      const removed = await fetch(`${postgrestUrl}relations?id=eq.${membership}`, {
        method: 'DELETE',
        headers,
      })
      expect(removed.status).toBe(204)
      expect(
        await (
          await fetch(`${postgrestUrl}blocks?select=updated_at&id=eq.${list}`, { headers })
        ).json()
      ).toEqual(focalBefore)
      await page.getByRole('button', { name: 'Refresh', exact: true }).click()
      await expect(content.getByRole('button', { name: /^fixture-org\/demo(?:\s|$)/ })).toHaveCount(
        0
      )
      await expect(content).toContainText('None collected')
      const updated = await fetch(`${postgrestUrl}blocks?id=eq.${list}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          content: JSON.stringify({
            node_id: 'FixtureList',
            name: 'Updated Favorites',
            description: null,
            slug: 'fixture-favorites',
            is_private: false,
          }),
        }),
      })
      expect(updated.status).toBe(204)
      await page.getByRole('button', { name: 'Refresh', exact: true }).click()
      await expect(
        content.getByRole('heading', { name: 'Updated Favorites', exact: true })
      ).toBeVisible()
      await page.goto(`/info-base/list/blocks/${invalid}/content`)
      await expect(content).toHaveCount(0)
      await expect(page.locator('.solved-content-popup__state')).toContainText(
        'invented_membership'
      )
      const lifecycle = await page.evaluate(async (blockId) => {
        type Sdk = typeof import('../../packages/core/src/index')
        const host = (
          globalThis as typeof globalThis & {
            __FEDERATION__: {
              __INSTANCES__: Array<{
                options: { name: string }
                loadShare(name: string): Promise<() => Sdk>
              }>
            }
          }
        ).__FEDERATION__.__INSTANCES__.find((instance) => instance.options.name === 'host')!
        const sdk = (await host.loadShare('@inkcre/core'))()
        const block = await sdk.Block.get(blockId)
        const original = sdk.Resolver.getClass(block.resolver)
        const cached = await sdk.ResolverCache.getResolver(block)
        class Replacement extends original {
          async getText() {
            return cached.getText()
          }
        }
        sdk.Resolver.unregister(block.resolver, original)
        sdk.Resolver.register(block.resolver, Replacement)
        try {
          const replacement = await sdk.ResolverCache.getResolver(block)
          return {
            text: await replacement.getText(),
            replacementDiffers: replacement !== cached,
            replacementUsesRegisteredClass: replacement.constructor === Replacement,
            wrongOwnerCannotUnregister: !sdk.Resolver.unregister(block.resolver, original),
          }
        } finally {
          sdk.Resolver.unregister(block.resolver, Replacement)
          sdk.Resolver.register(block.resolver, original)
        }
      }, repository)
      expect(lifecycle.replacementDiffers).toBe(true)
      expect(lifecycle.replacementUsesRegisteredClass).toBe(true)
      expect(lifecycle.wrongOwnerCannotUnregister).toBe(true)
      expect(lifecycle.text).toBe(
        'fixture-org/demo\n<script>unsafe()</script> Stored repository description\nLanguage: Python\nTopics: fixture, reader'
      )
      await page.goto('/extensions')
      await row.getByRole('button', { name: 'Disable', exact: true }).click()
      await expect(row.getByText('Not running', { exact: true })).toBeVisible()
      await page.goto(`/info-base/list/blocks/${repository}/content`)
      await expect(
        readerPopup.getByRole('heading', { name: 'The Web reader is installed' })
      ).toBeVisible()
      await readerPopup.getByRole('button', { name: 'Enable reader', exact: true }).click()
      await expect(
        content.getByRole('heading', { name: 'fixture-org/demo', exact: true })
      ).toBeVisible()
      async function openSettings(): Promise<void> {
        const contentPopup = page.getByRole('dialog', { name: 'Content' })
        if (await contentPopup.isVisible())
          await contentPopup.getByRole('button', { name: 'Close', exact: true }).click()
        await page.locator('button[aria-controls="app-side-panel"]').click()
        await page
          .getByLabel('Primary')
          .getByRole('link', { name: 'Settings', exact: true })
          .click()
        await expect(page.getByLabel('PostgREST URL')).toBeVisible()
      }
      async function setInterval(seconds: number): Promise<void> {
        await page
          .getByLabel('Lease renewal and job check interval (seconds; 0 disables)')
          .fill(String(seconds))
        await page.getByRole('button', { name: 'Save and use connection', exact: true }).click()
        await expect(
          page.getByText('Configuration saved successfully', { exact: true }).first()
        ).toBeVisible()
      }
      await openSettings()
      await setInterval(0)
      await page.goto(`/info-base/list/blocks/${repository}/content`)
      await expect(
        content.getByRole('heading', { name: 'fixture-org/demo', exact: true })
      ).toBeVisible()
      await page.clock.install()
      await page.clock.setFixedTime(new Date())
      const stoppedLeases = leaseRenewals
      const stoppedScans = jobScans
      await page.clock.fastForward(35_000)
      expect(leaseRenewals).toBe(stoppedLeases)
      expect(jobScans).toBe(stoppedScans)
      const localHost = await page.evaluate(async () => {
        type Sdk = typeof import('../../packages/core/src/index')
        const state = globalThis as typeof globalThis & {
          __FEDERATION__: {
            __INSTANCES__: Array<{
              options: { name: string }
              loadShare(name: string): Promise<() => Sdk>
            }>
          }
          githubReaderHost?: unknown
          githubReaderClass?: unknown
        }
        const host = state.__FEDERATION__.__INSTANCES__.find(
          (instance) => instance.options.name === 'host'
        )!
        const sdk = (await host.loadShare('@inkcre/core'))()
        state.githubReaderHost = host
        state.githubReaderClass = sdk.Resolver.getClass('extensions.github.repository.v1')
        return !!state.githubReaderClass
      })
      expect(localHost).toBe(true)
      await openSettings()
      await setInterval(2)
      await expect.poll(() => leaseRenewals).toBeGreaterThan(stoppedLeases)
      await expect.poll(() => jobScans).toBeGreaterThan(stoppedScans)
      await setInterval(0)
      const finalLeases = leaseRenewals
      const finalScans = jobScans
      await page.clock.fastForward(35_000)
      expect(leaseRenewals).toBe(finalLeases)
      expect(jobScans).toBe(finalScans)
      expect(
        await page.evaluate(async () => {
          type Sdk = typeof import('../../packages/core/src/index')
          const state = globalThis as typeof globalThis & {
            __FEDERATION__: {
              __INSTANCES__: Array<{
                options: { name: string }
                loadShare(name: string): Promise<() => Sdk>
              }>
            }
            githubReaderHost?: unknown
            githubReaderClass?: unknown
          }
          const host = state.__FEDERATION__.__INSTANCES__.find(
            (instance) => instance.options.name === 'host'
          )!
          const sdk = (await host.loadShare('@inkcre/core'))()
          return {
            resolverRegistered:
              sdk.Resolver.getClass('extensions.github.repository.v1') !== undefined,
          }
        })
      ).toEqual({ resolverRegistered: true })
      if (registryOrigin) {
        expect([...registryResponses]).toEqual(
          expect.arrayContaining([
            releasePath,
            new URL('mf-manifest.json', assetBase).pathname,
            new URL('remoteEntry.js', assetBase).pathname,
          ])
        )
      }
      expect(githubApiCalls).toBe(0)
      expect(defaultRegistryCalls).toBe(0)
    } finally {
      sibling.resolve()
      releaseRemoteEntry?.()
      if (!page.isClosed()) await page.goto('about:blank').catch(() => {})
      for (const id of createdRelations)
        await fetch(`${postgrestUrl}relations?id=eq.${id}`, { method: 'DELETE', headers })
      for (const { id } of createdBlocks)
        await fetch(`${postgrestUrl}blocks?id=eq.${id}`, { method: 'DELETE', headers })
      await fetch(`${postgrestUrl}peers?id=eq.${peerId}`, { method: 'DELETE', headers })
      if (configuredRegistry) {
        await fetch(`${postgrestUrl}configs?key=eq.extension.registry`, {
          method: 'DELETE',
          headers,
        })
      }
    }
  })
}
