import { strict as assert } from 'node:assert'
import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { fixture, webPeer } from './fixture.mjs'

const repo = process.cwd()
const { chromium } = await import(
  pathToFileURL(resolve(repo, 'node_modules/@playwright/test/index.mjs'))
)
const { origin, log, failures, close } = await fixture(repo)
const rounds = Number(process.env.ROUNDS ?? 5)
const browser = await chromium.launch({
  executablePath: process.env.HELIUM ?? '/Applications/Helium.app/Contents/MacOS/Helium',
  headless: true,
  args: [
    '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ],
})
const matches = '.info-base-list-view__match'
const nodes = '.vue-flow__node'
const edges = '.vue-flow__edge'
const preview = '.content-preview,.github-content--compact'
const viewport = '.vue-flow__transformationpane'
const graphMedia = '/info-base/graph?focal_block=5'
const graphHub = '/info-base/graph?focal_block=1'
const pauseForFrame = (page) =>
  page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now())))
      )
  )
const since = (start) => Math.round(performance.now() - start)
const result = { helVersion: browser.version(), viewport: '1280×800', rounds, cases: {} }

async function setup() {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: 'en-US',
  })
  await context.addInitScript(
    ({ origin, webPeer }) => {
      if (location.origin !== origin) return
      localStorage.setItem(
        'inkcre_app_config',
        JSON.stringify({
          INKCRE_PGREST_URL: origin + '/db/',
          INKCRE_JWT_SECRET: 'synthetic-fixture-no-private-data',
          INKCRE_PEER_ID: webPeer,
          peer_lease_renew_interval_seconds: 0,
        })
      )
      localStorage.setItem('inkcre-locale', 'en-US')
    },
    { origin, webPeer }
  )
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    if (
      url.hostname === 'api.github.com' &&
      url.pathname.startsWith('/repos/InKCre/impl-ts/releases')
    ) {
      const response = await fetch(origin + url.pathname + url.search)
      return route.fulfill({
        body: Buffer.from(await response.arrayBuffer()),
        status: response.status,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      })
    }
    return route.abort('blockedbyclient')
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  const consoleMessages = []
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type())) consoleMessages.push(message.text())
  })
  const cdp = await context.newCDPSession(page)
  return { context, page, cdp, consoleMessages }
}

function network(from, to = log.length, include = () => true) {
  const records = log.slice(from, to).filter((row) => include(row.path))
  const groups = {}
  for (const row of records) {
    let group = row.path
    if (group.startsWith('/media/')) group = '/media/*'
    if (group.startsWith('/assets/') || group.startsWith('/logo/')) group = 'Web assets'
    if (group.startsWith('/extensions/') || group.startsWith('/repos/')) group = 'GitHub loading'
    if (
      group.startsWith('/db/') &&
      !['/db/blocks', '/db/relations', '/db/storages'].includes(group)
    )
      group = 'Peer/Host bookkeeping'
    groups[group] ??= { requests: 0, completed: 0, requestBodyBytes: 0, responseBodyBytes: 0 }
    groups[group].requests++
    groups[group].requestBodyBytes += row.requestBytes
    if (row.end != null && !row.aborted) {
      groups[group].completed++
      groups[group].responseBodyBytes += row.bytes
    }
  }
  return groups
}

async function memory(cdp) {
  const { usedSize, embedderHeapUsedSize, backingStorageSize } =
    await cdp.send('Runtime.getHeapUsage')
  const dom = await cdp.send('Memory.getDOMCounters')
  return {
    jsBytes: usedSize,
    backingBytes: backingStorageSize,
    embedderBytes: embedderHeapUsedSize,
    domNodes: dom.nodes,
  }
}

async function waitCount(page, selector, count) {
  await page.waitForFunction(
    ([selector, count]) => document.querySelectorAll(selector).length === count,
    [selector, count]
  )
}

async function visibleCount(page, selector) {
  return page.locator(selector).evaluateAll(
    (elements) =>
      elements.filter((element) => {
        const bounds = element.getBoundingClientRect()
        return (
          bounds.width &&
          bounds.height &&
          bounds.bottom > 0 &&
          bounds.top < innerHeight &&
          bounds.right > 0 &&
          bounds.left < innerWidth
        )
      }).length
  )
}

async function list(context, path, expected, lexical, screenshot) {
  const { page, cdp } = context
  const from = log.length
  await page.goto(origin + path, { waitUntil: 'commit' })
  const shell = await page
    .waitForFunction(
      (selector) => (document.querySelector(selector) ? performance.now() : null),
      matches
    )
    .then((handle) => handle.jsonValue())
  const first = lexical ? matches : matches + ' .content-preview'
  const firstMs = await page
    .waitForFunction(
      (selector) => (document.querySelector(selector) ? performance.now() : null),
      first
    )
    .then((handle) => handle.jsonValue())
  const firstNetwork = network(from)
  await waitCount(
    page,
    lexical ? matches : '.info-base-list-view__match :is(' + preview + ')',
    expected
  )
  const allMs = await pauseForFrame(page)
  const ids = await page
    .locator(matches)
    .evaluateAll(
      (rows, lexical) =>
        rows.map((row) =>
          row
            .querySelector(lexical ? '.info-base-list-view__match-heading' : 'strong')
            ?.textContent.trim()
        ),
      lexical
    )
  if (lexical) {
    assert.equal(ids[0], 'Fixture Reader')
    assert.equal(ids[19], 'Synthetic item 019: field notes and references')
  } else {
    assert.deepEqual(
      ids,
      Array.from({ length: expected }, (_, i) => 'block:' + (i + 1))
    )
    assert.equal(
      await page
        .locator(matches + ' img')
        .first()
        .evaluate((element) => element.naturalWidth),
      1
    )
  }
  if (screenshot) await page.screenshot({ path: screenshot })
  return {
    shellMs: Math.round(shell),
    firstMs: Math.round(firstMs),
    allMs: Math.round(allMs),
    rows: ids.length,
    initiallyVisible: await visibleCount(page, matches),
    memory: await memory(cdp),
    firstNetwork,
    network: network(from),
  }
}

async function transformAction(page, button) {
  const before = await page.locator(viewport).getAttribute('style')
  const start = performance.now()
  await page.getByRole('button', { name: button, exact: true }).click()
  await page.waitForFunction(
    ([sel, old]) => document.querySelector(sel)?.getAttribute('style') !== old,
    [viewport, before]
  )
  return since(start)
}

async function graph(context, path, count, hub, screenshot) {
  const { page, cdp } = context
  const from = log.length
  await page.goto(origin + path, { waitUntil: 'commit' })
  await waitCount(page, nodes, count)
  const shell = await page.evaluate(() => performance.now())
  const selected = page.locator(
    hub
      ? nodes + '[data-id="1"] .github-content--compact'
      : nodes + '[data-id="5"] .content-preview'
  )
  const firstMs = await page
    .waitForFunction(
      (selector) => (document.querySelector(selector) ? performance.now() : null),
      hub ? nodes + ' .github-content--compact' : nodes + ' .content-preview'
    )
    .then((handle) => handle.jsonValue())
  const firstNetwork = network(from)
  await waitCount(page, '.block-node__content :is(' + preview + ')', count)
  assert.equal(await page.locator(edges).count(), count - 1)
  await selected.waitFor()
  const allMs = await pauseForFrame(page)
  const initial = network(from)
  const initiallyVisible = await visibleCount(page, nodes)
  const graphMemory = await memory(cdp)
  if (screenshot) await page.screenshot({ path: screenshot })
  const zoomMs = await transformAction(page, 'Zoom in')
  const detailFrom = log.length
  const start = performance.now()
  const detailId = hub ? 1 : 5
  await page.locator(nodes + '[data-id="' + detailId + '"] .block-node__inspect').press('Enter')
  await page
    .locator('.block-inspector-popup')
    .getByText('#' + detailId, { exact: true })
    .first()
    .waitFor()
  const inspectMs = since(start)
  const contentStart = performance.now()
  await page.getByRole('button', { name: 'View content', exact: true }).click()
  if (hub) await waitCount(page, '.solved-content-popup .github-related-row', 360)
  if (!hub)
    await page
      .locator('.solved-content-popup')
      .getByText('Synthetic item 004: field notes and references', { exact: true })
      .waitFor()
  const detailMs = since(contentStart)
  assert.equal(new URL(page.url()).searchParams.get('focal_block'), String(detailId))
  const detail = network(detailFrom)
  const detailMemory = await memory(cdp)
  await page
    .locator('.solved-content-popup')
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  await page.waitForURL((url) => url.pathname === '/info-base/graph/blocks/' + detailId)
  await page
    .locator('.block-inspector-popup')
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  await page.waitForURL((url) => url.pathname === '/info-base/graph')
  assert.equal(new URL(page.url()).searchParams.get('focal_block'), String(detailId))
  return {
    shellMs: Math.round(shell),
    firstMs: Math.round(firstMs),
    allMs: Math.round(allMs),
    nodes: count,
    initiallyVisible,
    memory: graphMemory,
    detailMemory,
    zoomMs,
    inspectMs,
    detailMs,
    firstNetwork,
    network: initial,
    detailNetwork: detail,
  }
}

async function stale(context, overlap = false) {
  const { page, consoleMessages } = context
  const from = log.length
  await page.goto(origin + '/?q=media&mode=semantic', { waitUntil: 'commit' })
  const slow = await page.waitForRequest((request) => request.url() === origin + '/media/voice.wav')
  const completed = page.waitForEvent('requestfinished', {
    predicate: (request) => request === slow,
  })
  const query = overlap ? 'replacement-overlap' : 'replacement'
  await page.getByRole('searchbox', { name: 'Search the info base' }).fill(query)
  const start = performance.now()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await waitCount(page, matches, overlap ? 2 : 1)
  await page
    .locator(matches + ' .content-preview')
    .last()
    .waitFor()
  const replacementMs = since(start)
  await completed
  await pauseForFrame(page)
  const visibleIds = await page.locator(matches + ' strong').allTextContents()
  assert.deepEqual(visibleIds, overlap ? ['block:3', 'block:7'] : ['block:6'])
  assert.equal(new URL(page.url()).searchParams.get('q'), query)
  const overlapPreviewText = overlap ? await page.locator(matches).first().innerText() : null
  return {
    replacementMs,
    previousMediaCompleted: true,
    previousMediaBytes: log.slice(from).find(({ path }) => path === '/media/voice.wav').bytes,
    visibleIds,
    overlapPreviewText,
    resolverWarnings: consoleMessages.filter((msg) => msg.includes('preview unavailable')).length,
  }
}

async function broaden({ page, cdp }) {
  await page.goto(origin + graphHub, { waitUntil: 'commit' })
  await waitCount(page, '.block-node__content :is(' + preview + ')', 21)
  await page.locator('.graph-view__options summary').click()
  await page.getByRole('combobox', { name: 'Neighborhood size' }).click()
  const from = log.length
  const start = performance.now()
  await page.getByRole('option', { name: 'Broad · 50 relations' }).click()
  await waitCount(page, nodes, 51)
  const shellMs = since(start)
  await waitCount(page, '.block-node__content :is(' + preview + ')', 51)
  assert.equal(await page.locator(edges).count(), 50)
  const allMs = since(start)
  return { shellMs, allMs, nodes: 51, memory: await memory(cdp), network: network(from) }
}

async function switchContext({ page }) {
  await page.goto(origin + '/?q=stress&mode=semantic', { waitUntil: 'commit' })
  await waitCount(page, '.info-base-list-view__match :is(' + preview + ')', 120)
  await page.locator(matches).last().press('Enter')
  await page.waitForURL((url) => url.pathname === '/info-base/list/blocks/120')
  const from = log.length
  await page.getByRole('tab', { name: 'Graph', exact: true }).press('Enter')
  await page.waitForURL((url) => url.pathname === '/info-base/graph/blocks/120')
  await waitCount(page, nodes, 20)
  const graphContainsSelectedNode = (await page.locator(nodes + '[data-id="120"]').count()) === 1
  assert.equal(
    await page.locator('.block-inspector-popup').getByText('#120', { exact: true }).count(),
    1
  )
  const graphUrl = new URL(page.url())
  assert.equal(graphUrl.searchParams.get('q'), 'stress')
  assert.equal(graphUrl.searchParams.get('mode'), 'semantic')
  const lookup = log
    .slice(from)
    .filter(({ path }) => path.startsWith('/peer/'))
    .map(({ path }) => path)
  await page.goBack()
  await page.waitForURL((url) => url.pathname === '/info-base/list/blocks/120')
  await waitCount(page, matches, 120)
  return {
    selectedBlock: 120,
    graphNodes: 20,
    graphContainsSelectedNode,
    lookup,
    listRowsAfterBack: 120,
  }
}

const workloads = [
  [
    'lexical20',
    (c, first) =>
      list(c, '/?q=fixture', 20, true, first && process.env.SCREENSHOTS ? 'list.png' : null),
  ],
  ['semantic20', (c) => list(c, '/?q=fixture&mode=semantic', 20, false)],
  ['semantic120Stress', (c) => list(c, '/?q=stress&mode=semantic', 120, false)],
  [
    'graphMedia',
    (c, first) =>
      graph(c, graphMedia, 20, false, first && process.env.SCREENSHOTS ? 'graph.png' : null),
  ],
  ['graphHub360', (c) => graph(c, graphHub, 21, true)],
  ['replaceWhileSlow', (c) => stale(c)],
  ['overlapWhileSlow', (c) => stale(c, true)],
  ['graphBroaden50', broaden],
  ['switchContext', switchContext],
]
try {
  for (const [name, workload] of workloads) {
    if (process.env.CASE && !name.includes(process.env.CASE)) continue
    result.cases[name] = []
    for (let i = 0; i < rounds; i++) {
      const ctx = await setup()
      try {
        result.cases[name].push(await workload(ctx, i === 0))
      } catch (error) {
        console.error(name, i + 1, error.message, ctx.consoleMessages.slice(-4), failures.slice(-4))
        throw error
      } finally {
        await ctx.context.close()
      }
    }
    console.log(name + ' verified (' + rounds + ' runs)')
  }
  assert.deepEqual(failures, [])
  await writeFile(
    process.env.RESULTS ?? 'baseline-results.json',
    JSON.stringify(result, null, 2) + '\n'
  )
} finally {
  await browser.close()
  await close()
}
