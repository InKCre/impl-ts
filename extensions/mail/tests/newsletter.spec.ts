import { expect, test } from '@playwright/test'

test('previews solve just the first sender and preferred body, never archives or attachments', async ({
  page,
}) => {
  await page.goto('/?preview=2&headers&flags&embedded')
  const card = page.locator('.email-preview')
  await expect(card).toContainText('Weekly research')
  await expect(card).toContainText('2@example.org')
  await expect(card).toContainText('Two useful articles')
  await expect(page.locator('body')).toHaveAttribute('data-reads', '70,62,10,13,11,12')
  await expect(page.locator('body')).toHaveAttribute('data-resolvers', '0')

  for (const [query, label] of [
    ['preview=1', 'Research Weekly'],
    ['preview=1&list-mode=plain', 'Reader Notes'],
    ['preview=77&embedded', 'image/png'],
  ] as const) {
    await page.goto('/?' + query)
    const body = page.locator('body')
    await expect(body).toContainText(label)
    await expect(body).toHaveAttribute('data-reads', '')
    await expect(body).not.toHaveAttribute('data-pages')
  }
})

test('one attachment read serves both the inline image and the link until the email closes', async ({
  page,
}) => {
  await page.goto('/?embedded')
  await page.getByText('Inline content', { exact: false }).click()
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  const link = page.getByRole('link', { name: 'Open', exact: true })
  await expect(link).toHaveAttribute('href', /^blob:/)
  const url = (await link.getAttribute('href'))!
  await page.getByRole('button', { name: '查看原文' }).first().click()
  const logo = page.frameLocator('iframe[title="Email HTML body"]').getByAltText('logo')
  await expect(logo).toHaveAttribute('src', url)
  await expect(page.locator('body')).toHaveAttribute('data-image-reads', '1')
  const readable = () =>
    page.evaluate(
      async (href) =>
        fetch(href).then(
          (response) => response.ok,
          () => false
        ),
      url
    )
  expect(await readable()).toBe(true)
  await page.getByRole('button', { name: 'Research Weekly · 查看各期' }).click()
  await expect(page.getByRole('heading', { name: 'Research Weekly' })).toBeVisible()
  expect(await readable()).toBe(false)
})

test('reading, original content and publication archive preserve meaningful differences', async ({
  page,
}) => {
  page.on('pageerror', (error) => console.error(error))
  const externalRequests: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('tracker.invalid') || request.url().includes('example.org')) {
      externalRequests.push(request.url())
    }
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Weekly research' })).toBeVisible()
  const body = page.frameLocator('iframe[title="Email HTML body"]')
  await expect(body.getByRole('heading', { name: 'Two useful articles' })).toBeVisible()
  await expect(body.getByRole('heading', { name: 'Article two' })).toBeVisible()
  await expect(body.getByRole('link', { name: 'Article one' })).toHaveAttribute(
    'href',
    'https://example.org/one?id=a%2Fb&edition=x%2By#section'
  )
  await expect(body.getByRole('link', { name: 'Unsubscribe' })).toHaveCount(0)
  await expect(body.getByText('Update your email preferences or unsubscribe')).toHaveCount(0)
  await expect(body.getByRole('link', { name: 'Read online' })).toHaveCount(0)
  await expect(body.getByText('Preview noise')).toHaveCount(0)
  await expect(page.getByText('Plain alternative should not appear twice')).toHaveCount(0)
  await expect(page.getByText('Inner plain alternative should not appear twice')).toHaveCount(0)
  await expect(page.getByText('Separate mixed section must remain.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('reading.png'), fullPage: true })
  await page.getByRole('button', { name: '查看原文' }).first().click()
  await expect(body.getByRole('link', { name: 'Unsubscribe' })).toBeVisible()
  await expect(body.getByAltText('tracker')).not.toHaveAttribute('src')
  await page.getByRole('button', { name: '阅读视图' }).click()
  await expect(body.getByRole('link', { name: 'Unsubscribe' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Research Weekly · 查看各期' }).click()
  await expect(page.getByRole('heading', { name: 'Research Weekly' })).toBeVisible()
  await expect(page.getByText('2 期', { exact: true })).toBeVisible()
  await expect(page.getByText('weekly.example.org', { exact: true })).not.toBeVisible()
  await expect(page.getByRole('button', { name: 'Weekly research', exact: true })).toHaveCount(2)
  await page.getByText('2 份投递副本').click()
  await expect(page.getByRole('button', { name: '打开投递副本 2' })).toBeVisible()
  await page.getByRole('button', { name: '打开投递副本 1' }).click()
  await expect(body.getByRole('heading', { name: 'Article two' })).toBeVisible()
  expect(externalRequests).toEqual([])
})

test('publication archive uses full-width rows and keyboard-accessible secondary details', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/?archive')
  const archive = page.getByRole('article', { name: '刊物归档' })
  const issues = archive.getByRole('list', { name: '各期邮件' })
  await expect(issues.getByRole('listitem')).toHaveCount(2)
  const issue = issues.getByRole('button', { name: 'Weekly research', exact: true }).first()
  const geometry = await issue.evaluate((button) => ({
    rowWidth: button.getBoundingClientRect().width,
    listWidth: button.closest('ol')!.getBoundingClientRect().width,
    height: button.getBoundingClientRect().height,
  }))
  expect(geometry.rowWidth).toBe(geometry.listWidth)
  expect(geometry.height).toBeGreaterThanOrEqual(44)
  await expect(issue).toHaveAccessibleDescription(/2026/)
  const copies = archive.locator('summary', { hasText: '2 份投递副本' })
  await copies.focus()
  await page.keyboard.press('Enter')
  await expect(archive.getByRole('button', { name: '打开投递副本 2' })).toBeVisible()
  const identity = archive.locator('summary', { hasText: '刊物信息' })
  await identity.focus()
  await page.keyboard.press('Space')
  await expect(archive.getByText('weekly.example.org', { exact: true })).toBeVisible()
  await issue.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Weekly research' })).toBeVisible()
})

test('mailing list management saves the display name and reading mode together and can restore both', async ({
  page,
}) => {
  await page.goto('/?archive&settings=enabled')
  await page.getByText('刊物信息', { exact: true }).click()
  await page.getByRole('textbox', { name: '显示名' }).fill('  Reader Notes  ')
  await expect(page.getByRole('checkbox', { name: '按刊物阅读' })).toHaveAccessibleDescription(
    '阅读方式适用于该列表的历史和新邮件。订阅由邮件服务管理。'
  )
  await page.getByRole('checkbox', { name: '按刊物阅读' }).uncheck()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('body')).toHaveAttribute(
    'data-mail-settings-request',
    JSON.stringify({ block: 1, display_name: 'Reader Notes', as_newsletter: false })
  )
  await expect(page.getByRole('status')).toHaveText('等待保存（任务 #1）')
  await expect(page.getByRole('heading', { name: 'Research Weekly' })).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('设置已保存。')

  const archive = page.getByRole('article', { name: '邮件列表' })
  await expect(archive.getByRole('heading', { name: 'Reader Notes' })).toBeVisible()
  await expect(archive.getByText('Research Weekly', { exact: true })).toBeVisible()
  await expect(archive.getByText('weekly.example.org', { exact: true })).toBeVisible()
  await expect(archive.getByText('2 封', { exact: true })).toBeVisible()
  await archive.getByRole('button', { name: 'Weekly research', exact: true }).first().click()
  await expect(page.getByRole('navigation', { name: '所属刊物' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Newsletter 阅读' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Reader Notes · 查看列表' }).click()
  await page.getByText('列表信息', { exact: true }).click()
  await page.getByRole('button', { name: '恢复原名' }).click()
  await page.getByRole('checkbox', { name: '按刊物阅读' }).check()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('body')).toHaveAttribute(
    'data-mail-settings-request',
    JSON.stringify({ block: 1, display_name: null, as_newsletter: true })
  )
  await expect(
    page
      .getByRole('article', { name: '刊物归档' })
      .getByRole('heading', { name: 'Research Weekly' })
  ).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('设置已保存。')
})

test('older deployments keep the archive and list information readable', async ({ page }) => {
  await page.goto('/?archive')
  await page.getByText('刊物信息', { exact: true }).click()
  await expect(page.getByText('当前部署尚未启用邮件列表管理。')).toBeVisible()
  await expect(page.getByText('weekly.example.org', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0)
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('a failed management job does not replace the persisted archive settings', async ({
  page,
}) => {
  await page.goto('/?archive&settings=failed')
  await page.getByText('刊物信息', { exact: true }).click()
  await page.getByRole('textbox', { name: '显示名' }).fill('Reader Notes')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText('任务 #1 未能保存设置，可重试。')
  await expect(page.getByRole('heading', { name: 'Research Weekly' })).toBeVisible()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
})

test('publication archive keeps long titles and unknown dates readable in a narrow container', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?archive=long')
  const archive = page.getByRole('article', { name: '刊物归档' })
  await expect(archive.getByText('日期未知')).toBeVisible()
  const title = archive.getByRole('button', { name: /A long newsletter title/ })
  await expect(title).toBeVisible()
  const layout = await archive.evaluate((element) => ({
    width: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }))
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width)
  await expect(archive.getByRole('listitem')).toHaveCount(2)
  await page.goto('/?archive=empty')
  await expect(page.getByText('暂无已归档邮件')).toBeVisible()
  await expect(page.getByRole('list', { name: '各期邮件' })).toHaveCount(0)
})

test('legacy multipart email keeps its HTML-first reading view', async ({ page }) => {
  await page.goto('/?legacy')
  const body = page.frameLocator('iframe[title="Email HTML body"]')
  await expect(body.getByRole('heading', { name: 'Legacy HTML content' })).toBeVisible()
  await expect(page.getByText('Legacy plain alternative')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '查看原文' })).toHaveCount(0)
})

test('newsletter layout reflows while data tables and image-only article links remain', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const body = page.frameLocator('iframe[title="Email HTML body"]')
  await expect(
    body.getByRole('heading', { name: 'Small heading must stay readable' })
  ).toBeVisible()
  const layout = await body.locator('body').evaluate((element) => ({
    width: element.clientWidth,
    scrollWidth: element.scrollWidth,
    headingSize: parseFloat(getComputedStyle(element.querySelector('h6')!).fontSize),
    bodySize: parseFloat(getComputedStyle(element).fontSize),
  }))
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width)
  expect(layout.headingSize).toBeGreaterThanOrEqual(layout.bodySize)
  await expect(body.getByRole('link', { name: '查看图片链接' })).toHaveAttribute(
    'href',
    'https://example.org/image-article'
  )
  await expect(body.getByRole('link', { name: 'Results chart' })).toHaveAttribute(
    'href',
    'https://example.org/chart'
  )
  await expect(body.locator('a[href="https://example.org/share"]')).toHaveCount(0)
  const table = body.getByRole('table', { name: 'Measurements' })
  await expect(table).toHaveAttribute('width', '180')
  await expect(table.getByRole('columnheader')).toHaveAttribute('colspan', '2')
  await expect(table.getByRole('cell', { name: 'Median' })).toHaveAttribute('rowspan', '2')
  await expect(table.getByRole('cell', { name: '43' })).toBeVisible()
  await page.getByRole('button', { name: '查看原文' }).first().click()
  await expect(body.locator('table[role="none"]')).toHaveAttribute('width', '670')
})

test('recall groups one email while preserving ambiguous, orphan and unavailable evidence', async ({
  page,
}) => {
  await page.goto('/?recall')
  const result = page.locator('#recall-result')
  await expect(result).toHaveAttribute('data-relation-reads', '2')
  const groups = JSON.parse((await result.textContent())!)
  expect(groups.map((group: { id: number }) => group.id)).toEqual([2, 4, 16, 17, 18])
  expect(groups[1].evidence.map((match: { id: number }) => match.id)).toEqual([4, 15])
  expect(groups[0].label).toBe('Weekly research')
  expect(groups[0].description).toContain('Research Weekly')
  expect(groups[1].description).toContain('Research Weekly')
  expect(groups[0].readable).toBe(true)
  expect(groups[0].excerpt).toBe('Article 11 tracker.invalid')
  expect(groups[0].evidence.map((match: { id: number }) => match.id)).toEqual([11, 2, 10])
  expect(groups[0].evidence.map((match: { rank: number }) => match.rank)).toEqual([10, 9, 8])
  expect(groups[0].evidence[0].excerpt).toContain('opaque-subscriber-token')
  expect(groups.flatMap((group: { evidence: unknown[] }) => group.evidence)).toHaveLength(8)
  expect(
    groups.every((group: { evidence: { unchanged: boolean }[] }) =>
      group.evidence.every((match) => match.unchanged)
    )
  ).toBe(true)
  expect(groups.slice(2).every((group: { readable: boolean }) => !group.readable)).toBe(true)
})

test('an incomplete owner lookup never hides a shared newsletter body', async ({ page }) => {
  for (const mode of ['partial', 'offline']) {
    await page.goto('/?recall=' + mode)
    const result = page.locator('#recall-result')
    await expect(result).toHaveAttribute('data-relation-reads', '1')
    expect(JSON.parse((await result.textContent())!)).toMatchObject([
      { id: 16, readable: false, evidence: [{ id: 16, unchanged: true }] },
    ])
  }
})

test('direct newsletter readers still resolve only unique owners', async ({ page }) => {
  await page.goto('/?recall=direct')
  await expect(page.locator('body')).toHaveAttribute('data-direct', '[2,2,null]')
  await page.goto('/?recall=direct-offline')
  await expect(page.locator('body')).toHaveAttribute('data-direct', '[null,null,null]')
})

test('lexical text excludes derived links while reading and default projections retain them', async ({
  page,
}) => {
  await page.goto('/?projection')
  const result = page.locator('#projection-result')
  await expect(result).toBeVisible()
  const projection = JSON.parse((await result.textContent())!)
  expect(projection.email).toBe('fallback@example.org')
  expect(projection.lexical).toContain('Article two')
  expect(projection.lexical).toContain('https://example.org/reference')
  expect(projection.lexical).toContain('left | right')
  expect(projection.lexical).not.toContain('https://example.org/one')
  expect(projection.lexical).not.toContain('tracker.invalid')
  expect(projection.default).toContain('https://example.org/one?id=a%2Fb&edition=x%2By')
  expect(projection.solved).toContain('https://example.org/one?id=a%2Fb&amp;edition=x%2By')
  expect(projection.raw).toContain('utm_source=mail')
})

test('desktop outline scrolls the reader, restores position and retains script isolation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?long')
  const frame = page.locator('iframe[title="Email HTML body"]')
  const body = page.frameLocator('iframe[title="Email HTML body"]')
  const outline = page.getByRole('navigation', { name: '文章目录' })
  await expect(outline).toBeVisible()
  await expect(frame).toHaveAttribute(
    'sandbox',
    'allow-same-origin allow-popups allow-popups-to-escape-sandbox'
  )
  await expect(body.locator('script, [onerror]')).toHaveCount(0)
  expect(await page.locator('body').getAttribute('data-message-script')).toBeNull()
  const layout = await page.locator('.newsletter-reader').evaluate((reader) => {
    const iframe = reader.querySelector('iframe')!
    const nav = reader.querySelector('aside')!
    return {
      sidebarRight: nav.getBoundingClientRect().right,
      bodyLeft: iframe.getBoundingClientRect().left,
      frameHeight: iframe.clientHeight,
      documentHeight: iframe.contentDocument!.documentElement.scrollHeight,
    }
  })
  expect(layout.sidebarRight).toBeLessThan(layout.bodyLeft)
  expect(Math.abs(layout.documentHeight - layout.frameHeight)).toBeLessThanOrEqual(1)
  await outline.getByRole('button', { name: 'Long article 10', exact: true }).click()
  const position = () =>
    page.locator('.newsletter-reader').evaluate((reader) => {
      const iframe = reader.querySelector('iframe')!
      const heading = [...iframe.contentDocument!.querySelectorAll('h2')].find(
        (el) => el.textContent === 'Long article 10'
      )!
      return (
        iframe.getBoundingClientRect().top +
        heading.getBoundingClientRect().top -
        document.getElementById('app')!.getBoundingClientRect().top
      )
    })
  await expect.poll(position).toBeGreaterThanOrEqual(20)
  expect(await position()).toBeLessThanOrEqual(30)
  await expect(outline).toBeInViewport()
  await outline.getByRole('button', { name: '下一篇', exact: true }).click()
  await expect(
    outline.getByRole('button', { name: 'Long article 11', exact: true })
  ).toHaveAttribute('aria-current', 'location')
  await outline.getByRole('button', { name: '上一篇', exact: true }).click()
  await page.reload()
  await page.getByRole('button', { name: '继续阅读：Long article 10', exact: true }).click()
  await expect.poll(position).toBeGreaterThanOrEqual(20)
  expect(await position()).toBeLessThanOrEqual(30)
  await page.getByRole('button', { name: '查看原文' }).first().click()
  await expect(frame).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox')
  await expect(outline).toHaveCount(0)
  await page.getByRole('button', { name: '阅读视图' }).click()
  await expect(outline).toBeVisible()
})

test('partial header replays respect numeric order and skip unrelated body reads', async ({
  page,
}) => {
  await page.goto('/?headers')
  await expect(page.locator('.content-email__sender')).toHaveText('2@example.org, 10@example.org')
  await page.getByText('Related messages · 2').click()
  await expect(page.locator('.content-email__message-link')).toHaveText([
    'Reference 2',
    'Reference 10',
  ])
  await expect(page.locator('body')).not.toHaveAttribute('data-pages')
  await page.goto('/?embedded')
  await expect(page.locator('body')).toHaveAttribute('data-embedded', /cid:logo/)
  await expect(page.locator('body')).toHaveAttribute('data-pages', '1')
})

test('publication history spans pages and retains deliveries from both sources', async ({
  page,
}) => {
  await page.goto('/?archive=paged')
  await expect(page.getByRole('listitem')).toHaveCount(2)
  await expect(page.locator('body')).toHaveAttribute('data-pages', '2')
  await expect(page.getByText('2 份投递副本')).toBeVisible()
})

test('message details keep flags scoped to the mailbox, including legacy tags', async ({
  page,
}) => {
  await page.goto('/?flags')
  await page.getByText('Message details', { exact: true }).click()
  const details = page.locator('.content-email__details')
  await expect(details.locator('dd > div')).toHaveText([
    'INBOX · \\Seen',
    'Archive · \\Flagged, Work',
    'Legacy · OldKeyword',
    'Cleared',
  ])
  await expect(details.getByText('\\Seen', { exact: true })).toHaveAttribute(
    'title',
    'The message has been read.'
  )
  await expect(details).not.toContainText('StaleKeyword')
  await page.goto('/?flags=partial')
  await page.getByText('Message details', { exact: true }).click()
  await expect(details.locator('dd > div')).not.toContainText(['Legacy · OldKeyword'])
  await expect(details).toContainText('OldKeyword')
})

test('ordinary mail opens once with all original evidence, including a rich-only hit', async ({
  page,
}) => {
  const read = async (mode: string) => {
    await page.goto('/?recall&ordinary=' + mode)
    const result = page.locator('#recall-result')
    await expect(result).toBeVisible()
    return JSON.parse((await result.textContent())!)
  }
  const groups = await read('all')
  expect(groups.map((item: { id: number }) => item.id)).toEqual([31, 34, 35])
  expect(groups[0].evidence.map((match: { id: number }) => match.id)).toEqual([33, 32, 31])
  expect(groups[0].label).toBe('Ordinary mail')
  expect(groups[0].readable).toBe(true)
  expect(await read('html')).toMatchObject([{ id: 31, evidence: [{ id: 33 }] }])
  expect((await read('offline')).map((item: { id: number }) => item.id)).toEqual([
    33, 32, 31, 34, 35,
  ])
  expect((await read('truncated')).map((item: { id: number }) => item.id)).toEqual([
    33, 32, 31, 34, 35,
  ])
})

test('Peer targets keep the preferred excerpt, batch publication names and preserve raw evidence', async ({
  page,
}) => {
  await page.goto('/?recall&targets')
  const result = page.locator('#recall-result')
  await expect(result).toHaveAttribute('data-relation-reads', '1')
  const groups = JSON.parse((await result.textContent())!)
  expect(groups).toMatchObject([
    {
      id: 2,
      label: 'Weekly research',
      description: expect.stringContaining('Research Weekly'),
      excerpt: 'Article 10 tracker.invalid',
      readable: true,
      evidence: [
        { id: 10, unchanged: true, excerpt: expect.stringContaining('opaque-subscriber-token') },
        { id: 11, unchanged: true },
      ],
    },
    {
      id: 4,
      description: expect.stringContaining('Research Weekly'),
      readable: true,
      evidence: [{ id: 15 }],
    },
    { id: 16, label: 'Shared', readable: false, evidence: [{ id: 16 }] },
  ])
})

test('search summaries use the current display name only for lists read as publications', async ({
  page,
}) => {
  for (const mode of ['renamed', 'plain']) {
    await page.goto(`/?recall&targets&list-mode=${mode}`)
    const result = page.locator('#recall-result')
    await expect(result).toHaveAttribute('data-relation-reads', '1')
    const groups = JSON.parse((await result.textContent())!)
    const authored = await page.evaluate(() =>
      new Date('2026-10-20T00:00:00Z').toLocaleDateString()
    )
    expect(groups[0]).toMatchObject({
      id: 2,
      label: 'Weekly research',
      description: mode === 'plain' ? authored : `Reader Notes · ${authored}`,
      evidence: [
        { id: 10, unchanged: true },
        { id: 11, unchanged: true },
      ],
    })
  }
})
