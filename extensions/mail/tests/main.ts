import { createApp, h, markRaw, ref, shallowRef, watch } from 'vue'
import {
  Block,
  Relation,
  ResolverCache,
  Resolver,
  TextResolver,
  HtmlResolver,
  ImageResolver,
  PeerManager,
  Job,
  JobManager,
  JobType,
  setInfoBaseRouter,
  presentLexicalMatches,
  presentRecallGroups,
  type InfoBaseRoute,
  type LexicalRetrievalMatch,
} from '@inkcre/core'
import '@inkcre/ui-web/styles'
import MailExtension from '../src'

await MailExtension.initialize?.()
import BodyRenderer from '../src/components/contentNewsletterBody.vue'
import BodyPreview from '../src/components/contentNewsletterPreview.vue'

for (const resolver of [TextResolver, HtmlResolver]) {
  resolver.previewRenderer = markRaw(BodyPreview)
  resolver.solvedContentRenderer = markRaw(BodyRenderer)
  Resolver.register(resolver.type, resolver)
}

const raw = `<div style="display:none">Preview noise</div>
<script>parent.document.body.dataset.messageScript = 'executed'</script>
<img src="https://tracker.invalid/attack" onerror="parent.document.body.dataset.messageScript = 'executed'">
<table role="none" width="670" cellpadding="40"><tr><td nowrap><h1>Two useful articles</h1>
<p>Article one explains unsubscribe design.</p>
<a href="https://example.org/one?id=a%2Fb&utm_source=mail&edition=x%2By#section">Article one</a>
<h2>Article two</h2><p>A separate article must survive.</p>
<p>Public reference https://example.org/reference</p><pre>left | right</pre>
<a href="https://example.org/two?page=2&mc_cid=track">Article two</a>
<img src="https://tracker.invalid/open" width="1" height="1" alt="tracker">
<a href="https://example.org/remove?token=secret">Unsubscribe</a>
<p>Update your email preferences or unsubscribe <a href="https://example.org/remove">here</a></p>
<a href="https://example.org/issue">Read online</a>
<a href="https://example.org/share"><img src="https://tracker.invalid/share" alt="share on facebook"></a>
<h6>Small heading must stay readable</h6>
<a href="https://example.org/image-article"><img src="https://tracker.invalid/article" width="630"></a>
<a href="https://example.org/chart"><img src="https://tracker.invalid/chart" alt="Results chart"></a>
<table aria-label="Measurements" width="180"><tr><th colspan="2">Measurements</th></tr><tr><td rowspan="2">Median</td><td>42</td></tr><tr><td>43</td></tr></table>
</td></tr></table>`
const blocks = new Map<number, Block>()
const settings = new URLSearchParams(location.search).get('settings')
const listMode = new URLSearchParams(location.search).get('list-mode')
function block(id: number, resolver: string, content: string): Block {
  const result = Block.parse({
    id,
    resolver,
    content,
    storage: null,
    updated_at: '2026-10-20T00:00:00Z',
  })
  blocks.set(id, result)
  return result
}
block(
  1,
  'extensions.mail.mailing_list.v1',
  JSON.stringify({
    list_id: 'weekly.example.org',
    name: 'Research Weekly',
    ...(listMode ? { display_name: 'Reader Notes', as_newsletter: listMode !== 'plain' } : {}),
  })
)
for (const id of [2, 3, 4]) {
  block(
    id,
    'extensions.mail.email.v1',
    JSON.stringify({
      message_id: id === 4 ? 'issue-2@example.org' : 'issue-1@example.org',
      subject: 'Weekly research',
      authored_at: '2026-10-20T00:00:00Z',
    })
  )
}
block(10, 'extensions.mail.newsletter_text.v1', 'Plain alternative should not appear twice')
block(
  11,
  'extensions.mail.newsletter_html.v1',
  raw +
    (new URLSearchParams(location.search).has('long')
      ? Array.from(
          { length: 20 },
          (_, index) =>
            `<h2>Long article ${index + 1}</h2>${'<p>Reading paragraphs with useful information.</p>'.repeat(12)}`
        ).join('')
      : '')
)
block(12, 'extensions.mail.newsletter_text.v1', 'Separate mixed section must remain.')
block(13, 'extensions.mail.newsletter_text.v1', 'Inner plain alternative should not appear twice')
block(14, 'core.text.v1', 'Legacy plain alternative')
block(15, 'core.html.v1', '<h1>Legacy HTML content</h1>')
block(5, 'extensions.mail.mailing_list.v1', blocks.get(1)!.content)
block(16, 'extensions.mail.newsletter_html.v1', '<h1>Shared body</h1>')
block(17, 'extensions.mail.newsletter_html.v1', '<h1>Orphan body</h1>')
block(18, 'uninstalled.type.v1', 'Unknown decoder')

const ordinary = new URLSearchParams(location.search).get('ordinary')
const recallMode = new URLSearchParams(location.search).get('recall')
if (ordinary) {
  block(
    31,
    'extensions.mail.email.v1',
    JSON.stringify({ message_id: 'weekly @ example', subject: 'Ordinary mail' })
  )
  block(32, 'core.text.v1', 'Weekly')
  block(33, 'core.html.v1', '<p>Weekly reminder</p>')
  block(34, 'core.text.v1', 'Independent attachment')
  block(35, 'core.text.v1', 'Same text but shared')
}
const archive = new URLSearchParams(location.search).get('archive')
if (archive === 'long') {
  block(
    4,
    'extensions.mail.email.v1',
    JSON.stringify({
      message_id: 'issue-2@example.org',
      subject: 'A long newsletter title with useful research and articles '.repeat(4),
      authored_at: null,
    })
  )
}

const headers = new URLSearchParams(location.search).has('headers')
if (headers) {
  for (const index of [10, 2]) {
    block(40 + index, 'extensions.mail.email.v1', JSON.stringify({ subject: 'Reference ' + index }))
    block(
      60 + index,
      'extensions.mail.email_address.v1',
      JSON.stringify({ address: index + '@example.org' })
    )
  }
}
const embedded = new URLSearchParams(location.search).has('embedded')
if (embedded) {
  block(77, 'extensions.mail.mime_part.v1', JSON.stringify({ media_type: 'image/png' }))
  blocks.get(11)!.content += '<img alt="logo" src="cid:logo">'
  let reads = 0
  class Logo extends ImageResolver {
    static override previewRenderer = markRaw(BodyPreview)
    static override solvedContentRenderer = markRaw(BodyRenderer)
    override async getRawContent() {
      document.body.dataset.imageReads = String(++reads)
      return Uint8Array.from(
        atob(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL0kAAAAASUVORK5CYII='
        ),
        (c) => c.charCodeAt(0)
      )
    }
  }
  Resolver.register(Logo.type, Logo)
  PeerManager.delegate = async (capability) => {
    if (capability !== 'extensions.mail.mime_part.materialize.v1') throw new Error(capability)
    const image = { id: 78, resolver: Logo.type, content: 'logo', storage: null }
    blocks.set(image.id, Block.parse(image))
    relations.push(
      Relation.parse({ id: relations.length + 1, from_: 77, to_: image.id, content: 'content' })
    )
    return { status: 200, body: image }
  }
}
const flags = new URLSearchParams(location.search).has('flags')
const partialFlags = new URLSearchParams(location.search).get('flags') === 'partial'
if (flags) {
  for (const [index, name] of ['INBOX', 'Archive', 'Legacy', 'Cleared'].entries()) {
    block(21 + index, 'extensions.mail.mailbox.v1', JSON.stringify({ name }))
  }
  block(25, 'extensions.mail.flag.v1', JSON.stringify({ name: 'OldKeyword' }))
  block(26, 'extensions.mail.flag.v1', JSON.stringify({ name: 'StaleKeyword' }))
}
block(30, 'extensions.mail.email.v1', JSON.stringify({ message_id: 'fallback@example.org' }))
const relations = [
  ...(headers
    ? [10, 2].flatMap((order) => [
        { from_: 2, to_: 40 + order, content: 'reference:' + order },
        { from_: 2, to_: 60 + order, content: JSON.stringify({ role: 'from', order }) },
      ])
    : []),
  ...(embedded
    ? [
        { from_: 2, to_: 77, content: JSON.stringify({ role: 'inline', part_id: '7' }) },
        { from_: 11, to_: 77, content: JSON.stringify({ type: 'embeds', reference: 'cid:logo' }) },
      ]
    : []),
  ...(archive === 'paged'
    ? Array.from({ length: 100 }, () => ({ from_: 5, to_: 4, content: 'publishes' }))
    : []),
  ...(flags
    ? [
        ...[
          [{ name: '\\Seen', description: 'The message has been read.' }],
          [{ name: '\\Flagged' }, { name: 'Work' }],
          undefined,
          [],
        ].map((flags, index) => ({
          from_: 21 + index,
          to_: 2,
          content: JSON.stringify({ type: 'contains', uid_validity: 3, uid: 1, flags }),
        })),
        { from_: 23, to_: 25, content: 'has' },
        ...(partialFlags ? [{ from_: 24, to_: 25, content: 'has' }] : []),
        { from_: 25, to_: 2, content: 'tags' },
        { from_: 24, to_: 26, content: 'has' },
        { from_: 26, to_: 2, content: 'tags' },
      ]
    : []),
  ...[2, 3].map((to_) => ({ from_: 1, to_, content: 'publishes' })),
  { from_: 5, to_: 4, content: 'publishes' },
  ...(ordinary
    ? [
        {
          from_: 31,
          to_: 32,
          content: JSON.stringify({ role: 'body', part_id: '1', alternative_groups: ['root'] }),
        },
        {
          from_: 31,
          to_: 33,
          content: JSON.stringify({ role: 'body', part_id: '2', alternative_groups: ['root'] }),
        },
        { from_: 31, to_: 34, content: JSON.stringify({ role: 'attachment', part_id: '3' }) },
        ...[31, 4].map((from_) => ({
          from_,
          to_: 35,
          content: JSON.stringify({ role: 'body', part_id: '4' }),
        })),
      ]
    : []),
  ...(new URLSearchParams(location.search).has('recall') ? [2, 4] : []).map((from_) => ({
    from_,
    to_: 16,
    content: JSON.stringify({ role: 'body', part_id: '3' }),
  })),
  { from_: 4, to_: 14, content: JSON.stringify({ role: 'body', part_id: '1' }) },
  { from_: 4, to_: 15, content: JSON.stringify({ role: 'body', part_id: '2' }) },
  ...[
    [10, '1.1', ['1']],
    [13, '1.2.1.1', ['1', '1.2.1']],
    [11, '1.2.1.2', ['1', '1.2.1']],
    [12, '2', []],
  ].map(([to_, part_id, alternative_groups]) => ({
    from_: 2,
    to_,
    content: JSON.stringify({ role: 'body', part_id, alternative_groups }),
  })),
].map((value, index) => Relation.parse({ id: index + 1, ...value }))

Block.find = async (id) => blocks.get(id) ?? null
const preview = new URLSearchParams(location.search).get('preview')
const reads: number[] = []
Block.getMany = async (ids) => {
  const keys = [...ids]
  reads.push(...keys)
  return keys.flatMap((id) => (blocks.has(id) ? [blocks.get(id)!] : []))
}
Block.dbApi.from = (() => ({
  select: () => ({
    eq: async (_column: string, value: string) => ({
      data: [...blocks.values()].filter((block) => block.resolver === value),
      error: null,
    }),
  }),
})) as unknown as typeof Block.dbApi.from

const manageType = JobType.parse({
  id: 'extensions.mail.manage_mailing_list.v1',
  description: 'Manage a mailing list',
  parameters_schema: {},
  default_timeout_seconds: 60,
})
JobType.getAll = async () => (settings ? [manageType] : [])
if (settings) {
  let submitted: Job | undefined
  let observed = false
  JobManager.create = async (type, parameters) => {
    if (type !== manageType.id) throw new Error(`Unexpected job type ${type}`)
    submitted = Job.parse({
      id: (submitted?.id ?? 0) + 1,
      type,
      parameters,
      abort_requested: false,
      timeout_seconds: 60,
      status: 'pending',
      created_at: new Date(),
      started_at: null,
      closed_at: null,
    })
    observed = false
    document.body.dataset.mailSettingsRequest = JSON.stringify(parameters)
    return submitted
  }
  Job.get = async (id) => {
    if (!submitted || id !== submitted.id) throw new Error(`Unexpected job ID ${id}`)
    if (!observed) {
      observed = true
      return submitted
    }
    if (!submitted.isTerminal) {
      const { block: listRef, display_name, as_newsletter } = submitted.parameters
      if (listRef !== 1) throw new Error(`Unexpected block ID ${String(listRef)}`)
      if (settings !== 'failed') {
        for (const id of [1, 5]) {
          const list = blocks.get(id)!
          list.content = JSON.stringify({
            ...JSON.parse(list.content),
            display_name,
            as_newsletter,
          })
        }
        const [html, text] = as_newsletter
          ? ['extensions.mail.newsletter_html.v1', 'extensions.mail.newsletter_text.v1']
          : ['core.html.v1', 'core.text.v1']
        for (const id of [10, 11, 12, 13]) {
          blocks.get(id)!.resolver = id === 11 ? html! : text!
        }
      }
      submitted.status = settings === 'failed' ? 'failed' : 'finished'
      submitted.closed_at = new Date()
    }
    return submitted
  }
}

Relation.getByBlock = async (id, endpoint) => {
  if (id === 11 || id === 15) throw new Error('Unexpected per-body relation read')
  if (id === 30) throw new Error('Email lexical projection read its neighbors')
  if (archive === 'empty') return []
  return relations.filter((item) =>
    endpoint === 'from_' || endpoint === 'to_'
      ? item[endpoint] === id
      : item.from_ === id || item.to_ === id
  )
}
let pages = 0
Relation.getEndpointPage = async ({ blockIds, endpoint, contents, cursor, limit }) => {
  const ids = new Set(blockIds)
  document.body.dataset.pages = String(++pages)
  const allowed = new Set(contents)
  return archive === 'empty'
    ? []
    : relations
        .filter(
          (row) =>
            (endpoint === 'both'
              ? ids.has(row.from_) || ids.has(row.to_)
              : ids.has(row[endpoint])) &&
            (!allowed.size || allowed.has(row.content)) &&
            (cursor === undefined || row.id < cursor)
        )
        .reverse()
        .slice(0, limit)
}
let relationReads = 0
Relation.dbApi.from = (() => {
  relationReads++
  let rows = relations
  const query = {
    select: () => query,
    eq: (column: keyof Relation, value: unknown) => {
      rows = rows.filter((row) => row[column] === value)
      return query
    },
    in: (column: keyof Relation, values: unknown[]) => {
      if (ordinary === 'offline' || recallMode?.endsWith('offline'))
        throw new Error('Relationship service unavailable')
      rows = rows.filter((row) => values.includes(row[column]))
      return query
    },
    // oxlint-disable-next-line unicorn/no-thenable
    then: (resolve: (value: unknown) => unknown) =>
      resolve({
        data: recallMode === 'partial' || partialFlags ? rows.slice(0, 1) : rows,
        count: rows.length + Number(ordinary === 'truncated'),
        error: null,
      }),
  }
  return query
}) as unknown as typeof Relation.dbApi.from

if (recallMode !== null) {
  const ids =
    recallMode === 'partial' || recallMode === 'offline'
      ? [16]
      : ordinary === 'html'
        ? [33]
        : ordinary
          ? [33, 32, 31, 34, 35]
          : [11, 2, 10, 4, 16, 17, 18, 15]
  const matches: LexicalRetrievalMatch[] = ids.map((id, index) => ({
    block: blocks.get(id)!,
    label: `Raw ${id}`,
    excerpt: `Article ${id} https://tracker.invalid/opaque-subscriber-token`,
    evidence: 'text_substring',
    rank: 10 - index,
  }))
  const grouped = new URLSearchParams(location.search).has('targets')
  if (recallMode.startsWith('direct')) {
    const direct = await Promise.all(
      [matches[0]!, matches[2]!, matches[4]!].map(
        async (match) =>
          (await (await ResolverCache.getResolver(match.block)).getRecallTarget(match))?.block.id ??
          null
      )
    )
    document.body.dataset.direct = JSON.stringify(direct)
  }
  const recall = grouped
    ? presentRecallGroups({
        groups: [
          { block: blocks.get(2)!, label: 'Mail', matches: [matches[2]!, matches[0]!] },
          { block: blocks.get(4)!, label: 'Mail', matches: [matches[7]!] },
          { block: blocks.get(16)!, label: 'Shared', matches: [matches[4]!] },
        ],
      })
    : presentLexicalMatches(matches)
  void recall.then((groups) => {
    createApp({
      render: () =>
        h(
          'pre',
          { id: 'recall-result', 'data-relation-reads': relationReads },
          JSON.stringify(
            groups.map((group) => ({
              id: group.block.id,
              label: group.label,
              description: group.description,
              excerpt: group.excerpt,
              readable: group.readable,
              evidence: group.matches.map((match) => ({
                id: match.block.id,
                excerpt: match.excerpt,
                rank: match.rank,
                unchanged: matches.includes(match),
              })),
            }))
          )
        ),
    }).mount('#app')
  })
}

const current = ref<InfoBaseRoute>({
  name: 'solved-content',
  block: preview
    ? Number(preview)
    : archive !== null
      ? 1
      : new URLSearchParams(location.search).has('legacy')
        ? 4
        : 2,
})
setInfoBaseRouter({
  current,
  push: (route) => {
    current.value = route
  },
  back: () => {
    current.value = { name: 'solved-content', block: 2 }
  },
})
const view = shallowRef<ReturnType<typeof h>>()
watch(
  current,
  async (route, _, onCleanup) => {
    if (route.name !== 'solved-content') return
    const target = blocks.get(route.block)!
    const Reader = Resolver.getClass(target.resolver)
    const resolver = new Reader(target)
    onCleanup(() => void resolver.dispose())
    const solvedContent = preview
      ? await resolver.getPreviewContent!()
      : await resolver.getSolvedContent({ materializeMissing: false })
    if (preview) {
      document.body.dataset.reads = reads.join(',')
      document.body.dataset.resolvers = String(ResolverCache.size())
    }
    if (
      embedded &&
      solvedContent &&
      typeof solvedContent === 'object' &&
      'embedded' in solvedContent
    ) {
      document.body.dataset.embedded = JSON.stringify(solvedContent.embedded)
    }
    const renderer = preview ? Reader.previewRenderer : Reader.solvedContentRenderer
    view.value = h(renderer, { resolver, solvedContent, block: target })
  },
  { immediate: true }
)
if (new URLSearchParams(location.search).has('projection')) {
  void (async () => {
    const resolver = await ResolverCache.getResolver(blocks.get(11)!)
    const email = await ResolverCache.getResolver(blocks.get(30)!)
    const projection = {
      email: await email.getText({ context: 'lexical', refresh: true }),
      lexical: await resolver.getText({ context: 'lexical' }),
      default: await resolver.getText(),
      raw: await resolver.getRawContent(),
      solved: await resolver.getSolvedContent(),
    }
    createApp({
      render: () => h('pre', { id: 'projection-result' }, JSON.stringify(projection)),
    }).mount('#app')
  })()
} else if (!new URLSearchParams(location.search).has('recall')) {
  if (archive !== null) {
    document.getElementById('app')!.style.cssText = 'width:860px;max-width:100%;margin:auto'
  }
  if (new URLSearchParams(location.search).has('long')) {
    document.getElementById('app')!.style.cssText =
      'width:900px;max-width:100%;height:650px;overflow:auto;margin:auto'
  }
  createApp({ render: () => view.value }).mount('#app')
}
