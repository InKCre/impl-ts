import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { SignJWT } from 'jose'

/** Exercise the Web graph and reading views with the real built Mail Native module. */
export function registerMailPreviewTest(): void {
  test('Mail path preview resolves the email and its attachment beyond the drawn edges', async ({
    page,
  }) => {
    const postgrestUrl = process.env.INKCRE_E2E_POSTGREST_URL!
    const jwtSecret = process.env.INKCRE_E2E_JWT_SECRET!
    const coreUrl = process.env.INKCRE_E2E_CORE_URL!
    const peerId = crypto.randomUUID()
    const producer = JSON.parse(
      await readFile(new URL('../../extensions/mail/package.json', import.meta.url), 'utf8')
    )
    const name = producer.inkcre.name as string
    const version = producer.version as string
    const registry = 'https://mail-registry.example'
    const assetBase = `${registry}/extensions/${name}/${version}/module-federation/`
    const cors = { 'Access-Control-Allow-Origin': '*' }
    await page.route('**/configs?**', async (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.get('key') !== 'eq.extension.registry') {
        await route.fallback()
        return
      }
      await route.fulfill({
        headers: cors,
        json: [
          {
            schema: 'extension.registry.config.v1',
            value: { extension_registry_url: registry },
          },
        ],
      })
    })
    await page.route(
      `${registry}/v2/extensions/${name}/distributions/module_federation/releases/${version}`,
      (route) =>
        route.fulfill({
          headers: cors,
          json: {
            name,
            nickname: 'Mail',
            version,
            distribution: 'module_federation',
            state: 'published',
            python: null,
            module_federation: {
              ...producer.inkcre.module_federation,
              manifest_url: `${assetBase}mf-manifest.json`,
            },
          },
        })
    )
    await page.route(`${assetBase}**`, async (route) => {
      const relative = new URL(route.request().url()).pathname.split('/module-federation/')[1]
      let body = await readFile(
        new URL(`../../extensions/mail/dist/web/${relative}`, import.meta.url)
      )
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
    await page.addInitScript(
      ({ postgrestUrl, jwtSecret, peerId }) => {
        if (window.top !== window) return
        localStorage.setItem(
          'inkcre_app_config',
          JSON.stringify({
            INKCRE_PGREST_URL: postgrestUrl,
            INKCRE_JWT_SECRET: jwtSecret,
            INKCRE_PEER_ID: peerId,
            peer_lease_renew_interval_seconds: 0,
          })
        )
      },
      { postgrestUrl, jwtSecret, peerId }
    )

    const authorization = await new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .setIssuer('inkcre-peer')
      .setAudience('inkcre-api')
      .sign(new TextEncoder().encode(jwtSecret))
    const headers = { Authorization: `Bearer ${authorization}`, 'Content-Type': 'application/json' }
    async function insert<Row>(path: string, body: unknown, onConflict?: 'ignore-duplicates') {
      const preference = onConflict
        ? `resolution=${onConflict},return=representation`
        : 'return=representation'
      const response = await fetch(new URL(path, postgrestUrl), {
        method: 'POST',
        headers: { ...headers, Prefer: preference },
        body: JSON.stringify(body),
      })
      expect(response.ok, await response.clone().text()).toBe(true)
      return (await response.json()) as Row[]
    }
    async function remove(path: string) {
      const response = await fetch(new URL(path, postgrestUrl), { method: 'DELETE', headers })
      expect(response.ok, await response.text()).toBe(true)
    }

    const createdBlocks: number[] = []
    let createdExtension = false
    try {
      await insert('peers', { id: peerId, name: 'Mail Graph acceptance', config_schema: {} })
      createdExtension =
        (
          await insert(
            'extensions?on_conflict=name&select=name',
            { name, nickname: 'Mail', config: {}, state: {} },
            'ignore-duplicates'
          )
        ).length > 0
      await insert('extension_peer_participations', {
        name,
        peer_id: peerId,
        distribution: 'module_federation',
        version,
        enabled: true,
      })
      const bodyText = 'The graph path omits this stored email body.'
      const attachmentFilename = 'field-note.pdf'
      const blocks = await insert<{ id: number }>(
        'blocks',
        [
          { resolver: 'extensions.mail.email.v1', content: JSON.stringify({ subject: 'Reply' }) },
          { resolver: 'extensions.mail.email.v1', content: JSON.stringify({ subject: 'Parent' }) },
          { resolver: 'core.html.v1', content: `<p>${bodyText}</p>` },
          {
            resolver: 'extensions.mail.mime_part.v1',
            content: JSON.stringify({
              media_type: 'application/pdf',
              filename: attachmentFilename,
            }),
          },
        ].map((row) => ({ ...row, storage: null }))
      )
      createdBlocks.push(...blocks.map(({ id }) => id))
      expect(createdBlocks).toHaveLength(4)
      const [email, parent, body, attachment] = createdBlocks
      await insert('relations', [
        { from_: email, to_: parent, content: 'parent:fixture' },
        { from_: email, to_: body, content: JSON.stringify({ role: 'body', part_id: '1' }) },
        {
          from_: email,
          to_: attachment,
          content: JSON.stringify({ role: 'attachment', part_id: '2' }),
        },
      ])

      const materializations: string[] = []
      page.on('request', (request) => {
        if (request.url() === `${coreUrl}mail/mime-parts/materialize`) {
          materializations.push(request.url())
        }
      })
      await page.goto(`/info-base/graph?path_from=${email}&path_to=${parent}`)
      const emailNode = page.locator(`.vue-flow__node[data-id="${email}"]`)
      await expect(page.locator('.vue-flow__edge')).toHaveCount(1)
      await expect(page.locator(`.vue-flow__node[data-id="${attachment}"]`)).toHaveCount(0)
      await expect(emailNode.locator('.email-preview p')).toContainText(bodyText)
      await emailNode.getByRole('button', { name: `Inspect entry #${email}` }).click()
      await page
        .locator('.block-inspector-popup')
        .getByRole('button', { name: 'View content' })
        .click()
      await expect(page.getByRole('region', { name: 'Attachments' })).toContainText(
        attachmentFilename
      )
      expect(materializations).toEqual([])
    } finally {
      if (createdBlocks.length) await remove(`blocks?id=in.(${createdBlocks.join(',')})`)
      await remove(`peers?id=eq.${peerId}`)
      if (createdExtension) await remove(`extensions?name=eq.${encodeURIComponent(name)}`)
    }
  })
}
