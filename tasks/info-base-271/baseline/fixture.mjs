import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { dirname, extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

export const webPeer = '00000000-0000-4000-8000-000000000001'
const corePeer = '00000000-0000-4000-8000-000000000002'
const date = '2026-01-01T00:00:00Z'
const account = 'extensions.github.account.v1'
const repository = 'extensions.github.repository.v1'
const image = 'core.image.v1'
const audio = 'core.audio.v1'
const pdf = 'core.pdf.v1'
const buildRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const text = (n) => `Synthetic item ${String(n).padStart(3, '0')}: field notes and references`
const block = (id, resolver, content, storage = null) => ({
  id,
  resolver,
  content,
  storage,
  updated_at: date,
})
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
}
const png = Buffer.concat([
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/tSMZi3MEAAAAAElFTkSuQmCC',
    'base64'
  ),
  Buffer.alloc(128 * 1024 - 69),
]).subarray(0, 128 * 1024)
const wav = Buffer.alloc(256 * 1024)
wav.write('RIFF', 0)
wav.writeUInt32LE(wav.length - 8, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(8000, 24)
wav.writeUInt32LE(16000, 28)
wav.writeUInt16LE(2, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(wav.length - 44, 40)

const pdfBytes = Buffer.alloc(64 * 1024, 32)
pdfBytes.write('%PDF-1.7\n% deterministic fixture for format preview\n')

function matchNumber(value, filter) {
  if (!filter) return true
  if (filter.startsWith('eq.')) return value === Number(filter.slice(3))
  if (filter.startsWith('lt.')) return value < Number(filter.slice(3))
  if (filter.startsWith('in.('))
    return filter
      .slice(4, -1)
      .split(',')
      .some((id) => value === Number(id))
  throw new Error(`Unexpected numeric filter ${filter}`)
}

export async function fixture(repo) {
  const git = JSON.parse(
    await readFile(
      process.env.GITHUB_PACKAGE ?? resolve(repo, 'extensions/github/package.json'),
      'utf8'
    )
  )
  const webDist = resolve(process.env.WEB_DIST ?? resolve(buildRoot, 'web-dist'))
  const githubDist = resolve(process.env.GITHUB_DIST ?? resolve(buildRoot, 'github-dist'))
  const cachedRelease = await readFile(resolve(githubDist, 'fixture-release.json'), 'utf8').then(
    JSON.parse,
    () => null
  )
  if (cachedRelease?.version) git.version = cachedRelease.version
  const prefix = '/extensions/inkcre/github/' + git.version + '/module-federation/'
  let origin
  let dataset
  const log = []
  const failures = []
  const media = {
    'photo.png': [png, 'image/png', 0],
    'voice.wav': [wav, 'audio/wav', 600],
    'archive.pdf': [pdfBytes, 'application/pdf', 0],
  }
  const peer = (id, fields) => ({
    id,
    name: 'Synthetic fixture',
    config: {},
    config_schema: {},
    labels: [],
    created_at: date,
    updated_at: date,
    lease_expires_at: null,
    application_version: '1.0.0',
    capabilities: [],
    ...fields,
  })
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, origin)
    const { pathname, searchParams: q } = url
    const bodyParts = []
    for await (const part of request) bodyParts.push(part)
    const body = Buffer.concat(bodyParts)
    const jsonRequest =
      body.length && request.headers['content-type']?.includes('application/json')
        ? JSON.parse(body)
        : undefined
    const record = {
      path: pathname,
      search: url.search,
      method: request.method,
      requestBytes: body.length,
      start: performance.now(),
      status: null,
      bytes: null,
      end: null,
    }
    log.push(record)
    function send(value, type = 'application/json', status = 200) {
      const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))
      record.status = status
      record.bytes = request.method === 'HEAD' ? 0 : bytes.length
      record.end = performance.now()
      if (response.destroyed) {
        record.aborted = true
        return
      }
      response.writeHead(status, {
        'Content-Type': type,
        'Content-Length': bytes.length,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Range',
        ...(request.method === 'HEAD' ? { 'Content-Range': '*/481' } : {}),
      })
      response.end(request.method === 'HEAD' ? undefined : bytes)
    }
    try {
      const { entries, hub, allBlocks, allRelations, remote } = dataset
      if (pathname.startsWith('/media/')) {
        const [bytes, type, wait] = media[pathname.split('/').at(-1)]
        if (wait) await delay(wait)
        return send(bytes, type)
      }
      if (pathname === '/peer/semantic' || pathname === '/peer/lexical') {
        const query = jsonRequest.query
        const candidates =
          query === 'replacement'
            ? entries.slice(4, 5)
            : query === 'replacement-overlap'
              ? [entries[1], entries[5]]
              : query === 'media'
                ? entries.slice(0, 4)
                : [hub, ...entries.slice(0, 119)]
        const title = (row) =>
          ({ 1: 'Fixture Reader', 2: 'Fixture Photo', 3: 'Fixture Voice', 4: 'Fixture PDF' })[
            row.id
          ] ?? text(row.id - 1)
        if (pathname.endsWith('/semantic')) {
          const limit = query === 'stress' ? 120 : jsonRequest.options.limit
          return send({
            profile: 1,
            metric: 'cosine',
            matches: candidates
              .slice(0, limit)
              .map((entity, index) => ({ type: 'block', entity, score: 1 - index / 200 })),
          })
        }
        return send({
          groups: candidates.slice(0, jsonRequest.limit).map((row, rank) => ({
            block: row,
            label: title(row),
            matches: [
              {
                block: { id: row.id, resolver: row.resolver },
                label: title(row),
                excerpt: title(row) + ' · matched excerpt',
                evidence: 'text_substring',
                rank,
              },
            ],
          })),
        })
      }
      if (pathname.startsWith('/db/')) {
        const only = (rows, single = false) => send(single ? (rows[0] ?? null) : rows)
        const selected = (rows, key) => rows.filter((item) => matchNumber(item[key], q.get(key)))
        const limit = Number(q.get('limit') ?? Infinity)
        const single = request.headers.accept?.includes('pgrst.object')
        switch (pathname.slice(4)) {
          case 'peers':
            return only(
              q.get('id')?.startsWith('eq.')
                ? [peer(webPeer), remote].filter(({ id }) => q.get('id') === 'eq.' + id)
                : [remote],
              single
            )
          case 'blocks':
            return only(selected(allBlocks, 'id').slice(0, limit), single)
          case 'relations': {
            let rows = selected(selected(selected(allRelations, 'id'), 'from_'), 'to_')
            if (q.has('or')) {
              const id = Number(q.get('or').match(/from_\.eq\.(\d+)/)?.[1])
              rows = rows.filter(({ from_, to_ }) => from_ === id || to_ === id)
            }
            if (q.get('order')?.includes('.desc')) rows.sort((a, b) => b.id - a.id)
            return only(rows.slice(0, limit), single)
          }
          case 'storages':
            return only([{ id: 1, type: 'http', nickname: 'Synthetic HTTP', config: {} }], single)
          case 'extensions':
            return only([
              {
                name: 'inkcre/github',
                config: {},
                created_at: date,
                updated_at: date,
                installations: {
                  [webPeer]: {
                    distribution: 'module_federation',
                    version: git.version,
                    enabled: true,
                    config_schema: null,
                    source_repository: 'https://github.com/InKCre/impl-ts',
                  },
                },
              },
            ])
          case 'configs':
          case 'jobs':
          case 'logs':
            return only([])
          case 'rpc/renew_peer_lease':
            return send(new Date(Date.now() + 120000).toISOString())
          default:
            throw new Error(`Unhandled DB endpoint ${pathname}`)
        }
      }
      if (pathname.startsWith('/repos/InKCre/impl-ts/releases')) {
        const descriptor = {
          schema_version: 1,
          source_path: 'extensions/github',
          ...git.inkcre.module_federation,
          manifest_url: origin + prefix + 'mf-manifest.json',
        }
        const release = {
          tag_name: 'inkcre-ext/inkcre/github/module_federation/v' + git.version,
          draft: false,
          body: '<!-- inkcre-release\n' + JSON.stringify(descriptor) + '\n-->',
        }
        return send(pathname.endsWith('/releases') ? [release] : release)
      }
      const isGit = pathname.startsWith(prefix)
      const dir = isGit ? githubDist : webDist
      const rel = isGit ? pathname.slice(prefix.length) : pathname.slice(1)
      const file = resolve(dir, rel && extname(rel) ? rel : 'index.html')
      if (!file.startsWith(dir + sep)) throw new Error('Static path escapes build directory')
      let bytes = await readFile(file)
      if (isGit && file.endsWith('mf-manifest.json')) {
        const manifest = JSON.parse(bytes)
        manifest.metaData.publicPath = 'auto'
        bytes = Buffer.from(JSON.stringify(manifest))
      }
      return send(bytes, mime[extname(file)] ?? 'application/octet-stream')
    } catch (error) {
      failures.push({ name: error.name, message: error.message, path: pathname })
      send({ message: error.message }, 'application/json', 500)
    }
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  origin = 'http://127.0.0.1:' + server.address().port
  const entries = Array.from({ length: 120 }, (_, i) => block(i + 2, 'core.text.v1', text(i + 1)))
  entries[0] = block(2, image, origin + '/media/photo.png', 1)
  entries[1] = block(3, audio, origin + '/media/voice.wav', 1)
  entries[2] = block(4, pdf, origin + '/media/archive.pdf', 1)
  const hub = block(
    1,
    account,
    JSON.stringify({
      node_id: 'fixture-account',
      kind: 'user',
      login: 'fixture-reader',
      name: 'Fixture Reader',
      url: origin + '/fixture-account',
    })
  )
  const targets = Array.from({ length: 360 }, (_, i) =>
    block(
      1001 + i,
      repository,
      JSON.stringify({
        node_id: `fixture-repo-${i + 1}`,
        name_with_owner: `fixture/repo-${String(i + 1).padStart(3, '0')}`,
        description: 'Synthetic repository used as related material.',
        primary_language: 'TypeScript',
        topics: ['fixture', 'graph'],
        is_private: false,
        is_archived: false,
        url: origin + '/fixture-repo',
      })
    )
  )
  const relations = targets.map((target, i) => ({
    id: 2001 + i,
    from_: 1,
    to_: target.id,
    content: 'stars',
    updated_at: date,
  }))
  const entryRelations = entries
    .slice(0, 20)
    .map((target, i) => ({
      id: 3001 + i,
      from_: 5,
      to_: target.id,
      content: 'reference',
      updated_at: date,
    }))
    .filter((relation) => relation.from_ !== relation.to_)
  const allBlocks = [hub, ...entries, ...targets]
  const allRelations = [...relations, ...entryRelations]
  const remote = peer(corePeer, {
    lease_expires_at: '2099-01-01T00:00:00Z',
    capabilities: [
      ['core.feature_retrieval.lexical.targets.v1', 'lexical'],
      ['core.semantic_retrieval.v1', 'semantic'],
    ].map(([id, path]) => ({
      id,
      inbound: {
        protocol: 'core.peer.protocol.http.v1',
        parameters: { method: 'POST', url: origin + '/peer/' + path },
      },
    })),
  })
  dataset = { entries, hub, allBlocks, allRelations, remote }
  return { origin, log, failures, close: () => new Promise((done) => server.close(done)) }
}
