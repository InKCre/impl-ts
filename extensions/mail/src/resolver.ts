import { markRaw } from 'vue'
import {
  Block,
  PeerManager,
  PeerProtocolResponseSchema,
  Relation,
  Resolver,
  type LexicalRecallMatch,
  type LexicalRetrievalMatch,
  type ProjectionOptions,
  type RecallTarget,
} from '@inkcre/core'

import ContentEmail from './components/contentEmail/contentEmail.vue'
import ContentEmailPreview from './components/contentEmail/contentEmailPreview.vue'
import ContentMailFact from './components/contentMailFact/contentMailFact.vue'
import ContentMailFactPreview from './components/contentMailFact/contentMailFactPreview.vue'
import ContentMimePart from './components/contentMimePart/contentMimePart.vue'
import ContentMimePartPreview from './components/contentMimePart/contentMimePartPreview.vue'
import ContentMailingList from './components/contentMailingList.vue'
import ContentNewsletterBody from './components/contentNewsletterBody.vue'
import ContentNewsletterPreview from './components/contentNewsletterPreview.vue'
import {
  HTML_BODIES,
  TEXT_BODIES,
  NEWSLETTER_HTML,
  NEWSLETTER_TEXT,
  cleanNewsletterHtml,
  cleanNewsletterText,
  htmlText,
  readingBodies,
} from './newsletter'
import {
  CanonicalEmailAddressSchema,
  CanonicalEmailSchema,
  CanonicalMailingListSchema,
  CanonicalMailFlagSchema,
  CanonicalMailboxSchema,
  CanonicalMimePartSchema,
  ComponentRelationSchema,
  ContainsRelationSchema,
  EmbeddedReferenceRelationSchema,
  OutgoingRelationSchema,
  mailingListName,
  parseJson,
  type CanonicalEmailAddress,
  type ComponentRelation,
  type ParticipantRelation,
  type CanonicalMailFlag,
  type CanonicalMailbox,
  type SolvedMailingList,
  type SolvedBlock,
  type SolvedEmail,
  type EmailPreview,
  type SolvedMimePart,
} from './schema'

export const MAIL_MIME_PART_MATERIALIZE_CAPABILITY = 'extensions.mail.mime_part.materialize.v1'

async function solveBlock<T>(
  reader: Resolver<unknown, T>,
  options: ProjectionOptions
): Promise<SolvedBlock<T>> {
  return {
    block: reader.block,
    solvedContent: await reader.getSolvedContent({ ...options, materializeMissing: false }),
  }
}

// An email owns its MIME parts. An individual part owns the reader for its file.
// Keep the previous view usable until a refresh succeeds.
abstract class AttachmentOwner<T> extends Resolver<string, T> {
  private attachments: Resolver[] | null = []

  protected abstract read(options: ProjectionOptions, attachments: Resolver[]): Promise<T>

  protected async _getSolvedContent(options: ProjectionOptions): Promise<T> {
    const next: Resolver[] = []
    let release = next
    try {
      const result = await this.read(options, next)
      if (this.attachments) {
        release = this.attachments
        this.attachments = next
      }
      return result
    } finally {
      await Promise.all(release.map((reader) => reader.dispose()))
    }
  }

  override async dispose() {
    const readers = this.attachments ?? []
    this.attachments = null
    await Promise.all(readers.map((reader) => reader.dispose()))
  }
}

function parseRelation(content: string): unknown {
  try {
    return parseJson(content)
  } catch {
    return null
  }
}

// Bound PostgREST's id=in.(...) URL, including long publication histories.
function* batches(ids: Iterable<number>) {
  const refs = [...new Set(ids)]
  for (let i = 0; i < refs.length; i += 100) yield refs.slice(i, i + 100)
}

async function blocksById(ids: Iterable<number>): Promise<Map<number, Block>> {
  const blocks = new Map<number, Block>()
  for (const batch of batches(ids)) {
    for (const block of await Block.getMany(batch)) blocks.set(block.id, block)
  }
  return blocks
}

// Endpoint pages are newest first. Restore source order and then creation order.
async function outgoing(sources: Block[], contents?: string[]) {
  const bySource = new Map<number, Relation[]>(sources.map(({ id }) => [id, []]))
  for (const blockIds of batches(bySource.keys())) {
    let cursor: number | undefined
    for (;;) {
      const page = await Relation.getEndpointPage({
        blockIds,
        endpoint: 'from_',
        contents,
        cursor,
        limit: 100,
      })
      for (const edge of page) bySource.get(edge.from_)!.push(edge)
      if (page.length < 100) break
      cursor = page[page.length - 1]!.id
    }
  }
  return [...bySource.values()].flatMap((edges) => edges.reverse())
}

async function incoming(ids: number[], content?: 'has' | 'publishes') {
  const rows = []
  for (const batch of batches(ids)) {
    const query = Relation.dbApi
      .from()
      .select('from_,to_,content', { count: 'exact' })
      .in('to_', batch)
    const { data, count, error } = await (content ? query.eq('content', content) : query)
    if (error) throw error
    // A truncated response cannot establish ownership.
    if (!data || count !== data.length) return []
    rows.push(...data)
  }
  return rows
}

function headerOrder(edge: Relation) {
  return Number(/^(?:parent|reference):(\d+)$/.exec(edge.content)?.[1] ?? 0)
}

function emailRecord(block: Block) {
  return { block, solvedContent: CanonicalEmailSchema.parse(parseJson(block.content)) }
}

// Shared only by readers in the same search, never across searches or libraries.
const publicationNames = new WeakMap<readonly Block[], Promise<Map<number, Set<string>>>>()

async function loadPublications(targets: readonly Block[]) {
  const emails = targets.filter((b) => b.resolver === EmailResolver.type).map((b) => b.id)
  const rows = await incoming(emails, 'publishes')
  const publishers = await blocksById(
    rows.flatMap((row) => (row.from_ === null ? [] : [row.from_]))
  )
  const names = new Map<number, string>()
  for (const block of publishers.values()) {
    if (block.resolver !== MailingListResolver.type) continue
    const list = CanonicalMailingListSchema.parse(parseJson(block.content))
    if (list.as_newsletter) names.set(block.id, mailingListName(list))
  }
  const result = new Map<number, Set<string>>()
  for (const { from_, to_ } of rows) {
    if (from_ === null || to_ === null) continue
    const name = names.get(from_)
    if (!name) continue
    const items = result.get(to_) ?? new Set()
    items.add(name)
    result.set(to_, items)
  }
  return result
}

async function emailRecallTarget(
  block: Block,
  match: LexicalRecallMatch,
  targets: readonly Block[] = [block]
): Promise<RecallTarget | null> {
  let pending = publicationNames.get(targets)
  if (!pending) {
    pending = loadPublications(targets).catch((error: unknown) => {
      console.warn('[Mail] Publication names unavailable', error)
      return new Map<number, Set<string>>()
    })
    publicationNames.set(targets, pending)
  }
  const publications = (await pending).get(block.id) ?? []
  const email = CanonicalEmailSchema.parse(parseJson(block.content))
  return {
    block,
    label: email.subject || '无主题',
    description: [...publications, email.authored_at?.toLocaleDateString()]
      .filter(Boolean)
      .join(' · '),
    excerpt: match.excerpt.replace(/https?:\/\/[^\s<>)]+/g, (value) => {
      try {
        return new URL(value).hostname
      } catch {
        return value
      }
    }),
  }
}

export class EmailResolver extends AttachmentOwner<SolvedEmail> {
  static readonly type = 'extensions.mail.email.v1'
  static readonly previewRenderer = markRaw(ContentEmailPreview)
  static readonly solvedContentRenderer = markRaw(ContentEmail)

  // A body identifies the email to open, not an assertion of equivalent content.
  static async findRecallOwners(matches: readonly Pick<LexicalRetrievalMatch, 'block'>[]) {
    const bodies = matches
      .filter(({ block }) => HTML_BODIES.has(block.resolver) || TEXT_BODIES.has(block.resolver))
      .map(({ block }) => block.id)
    const result = new Map<number, Block>()
    const owners = new Map<number, number | null>()
    for (const { from_, to_, content } of await incoming(bodies)) {
      if (from_ === null || to_ === null) continue
      if (ComponentRelationSchema.safeParse(parseRelation(content)).data?.role !== 'body') continue
      const previous = owners.get(to_)
      owners.set(to_, previous === undefined || previous === from_ ? from_ : null)
    }
    const emails = await blocksById([...owners.values()].filter((id) => id !== null))
    for (const [part, id] of owners) {
      const email = id === null ? undefined : emails.get(id)
      if (email?.resolver === EmailResolver.type) result.set(part, email)
    }
    return result
  }

  override getRecallTarget(
    match: LexicalRecallMatch,
    targets?: readonly Block[],
    localTargets?: readonly Block[]
  ): Promise<RecallTarget | null> {
    return emailRecallTarget(this.block, match, targets ?? localTargets)
  }

  private async readMessage(options: ProjectionOptions, view: 'preview' | 'text' | 'full') {
    const root = CanonicalEmailSchema.parse(parseJson(await this.getRawContent(options)))
    const relations = await this.getRelations({
      refresh: options.refresh,
      includeIn: view === 'full',
    })
    const links = relations
      .map((edge) => {
        const outgoing = edge.from_ === this.block.id
        const data = outgoing
          ? OutgoingRelationSchema.safeParse(parseRelation(edge.content)).data
          : undefined
        return { edge, id: outgoing ? edge.to_ : edge.from_, data }
      })
      .filter(
        ({ data }) =>
          view === 'full' || data?.role === 'body' || (view === 'preview' && data?.role === 'from')
      )
    const blocks = await blocksById(links.map(({ id }) => id))
    const bodies: { block: Block; relation: ComponentRelation }[] = []
    const addresses: { block: Block; relation: ParticipantRelation }[] = []
    const details: { edge: Relation; block: Block; data: ComponentRelation | undefined }[] = []
    for (const { edge, id, data } of links) {
      const block = blocks.get(id)
      if (!block) continue
      if (data?.role === 'body') {
        if (HTML_BODIES.has(block.resolver) || TEXT_BODIES.has(block.resolver))
          bodies.push({ block, relation: data })
      } else if (data && 'order' in data) {
        if (block.resolver === EmailAddressResolver.type) addresses.push({ block, relation: data })
      } else details.push({ edge, block, data })
    }

    addresses.sort((a, b) => a.relation.order - b.relation.order)
    const selected = view === 'full' ? bodies : readingBodies(bodies)
    if (view === 'preview') {
      selected.splice(1)
      addresses.splice(1)
    }
    const message: EmailPreview = { root, bodies: [], participants: [] }
    for (const { block, relation } of selected) {
      const Reader = Resolver.getClass(block.resolver)
      const reader = new Reader(block)
      try {
        const { solvedContent } = await solveBlock(reader, options)
        if (typeof solvedContent !== 'string') throw new TypeError('邮件正文不是文本')
        message.bodies.push({ block, solvedContent, relation })
      } finally {
        await reader.dispose()
      }
    }
    for (const { block, relation } of addresses) {
      message.participants.push({
        relation,
        address: await solveBlock(new EmailAddressResolver(block), options),
      })
    }
    return { message, details, blocks }
  }

  override async getPreviewContent(options: ProjectionOptions = {}): Promise<EmailPreview> {
    return (await this.readMessage(options, 'preview')).message
  }

  protected async read(options: ProjectionOptions, attachments: Resolver[]): Promise<SolvedEmail> {
    const { message, details, blocks } = await this.readMessage(options, 'full')
    const result: SolvedEmail = {
      ...message,
      mailingLists: [],
      mimeParts: [],
      mailboxes: [],
      flags: [],
      parents: [],
      references: [],
      embedded: [],
    }

    // A partial replay can retain reference:10 and insert reference:2 later.
    details.sort((a, b) => headerOrder(a.edge) - headerOrder(b.edge))
    for (const { edge: relation, block: related, data } of details) {
      if (relation.from_ === this.block.id) {
        if (data && related.resolver === MailMimePartResolver.type) {
          const part = new MailMimePartResolver(related)
          attachments.push(part)
          result.mimeParts.push({ ...(await solveBlock(part, options)), relation: data })
        } else if (related.resolver === EmailResolver.type) {
          if (relation.content.startsWith('parent:')) result.parents.push(emailRecord(related))
          if (relation.content.startsWith('reference:'))
            result.references.push(emailRecord(related))
        }
        continue
      }

      const contains = ContainsRelationSchema.safeParse(parseRelation(relation.content))
      if (relation.content === 'publishes' && related.resolver === MailingListResolver.type) {
        const publication = CanonicalMailingListSchema.parse(parseJson(related.content))
        if (
          !result.mailingLists.some((item) => item.solvedContent.list_id === publication.list_id)
        ) {
          result.mailingLists.push({ block: related, solvedContent: publication })
        }
      } else if (contains.success && related.resolver === MailboxResolver.type) {
        result.mailboxes.push({
          relation: contains.data,
          mailbox: await solveBlock(new MailboxResolver(related), options),
        })
      } else if (relation.content === 'tags' && related.resolver === MailFlagResolver.type) {
        result.flags.push({ flag: await solveBlock(new MailFlagResolver(related), options) })
      }
    }

    const owners = await incoming(
      result.flags.map(({ flag }) => flag.block.id),
      'has'
    )
    for (const item of result.flags) {
      const matching = owners.filter((edge) => edge.to_ === item.flag.block.id)
      if (matching.length === 1 && matching[0]!.from_ !== null) item.mailboxId = matching[0]!.from_
    }

    if (!result.mimeParts.length) return result
    const mimeParts = new Map(result.mimeParts.map((part) => [part.block.id, part]))
    const html = result.bodies.flatMap(({ block }) =>
      HTML_BODIES.has(block.resolver) ? [block] : []
    )
    for (const edge of await outgoing(html)) {
      const embedded = EmbeddedReferenceRelationSchema.safeParse(parseRelation(edge.content))
      const mimePart = mimeParts.get(edge.to_)
      if (embedded.success && mimePart) {
        result.embedded.push({
          body: blocks.get(edge.from_)!,
          reference: embedded.data.reference,
          mimePart,
        })
      }
    }
    return result
  }

  async materializeMimePart(blockRef: number): Promise<SolvedEmail> {
    const block = await Block.get(blockRef)
    if (block.resolver !== MailMimePartResolver.type) {
      throw new TypeError(`Block ${blockRef} is not a Mail MIME part`)
    }
    await new MailMimePartResolver(block).readPart({ refresh: true, materializeMissing: true })
    return this.getSolvedContent({ refresh: true, materializeMissing: false })
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    if (options.context === 'lexical') {
      const root = CanonicalEmailSchema.parse(parseJson(await this.getRawContent(options)))
      return root.subject || root.message_id || 'email'
    }
    const { message: email } = await this.readMessage(options, 'text')
    const texts = email.bodies.map((body) =>
      HTML_BODIES.has(body.block.resolver) ? htmlText(body.solvedContent) : body.solvedContent
    )
    return [email.root.subject, ...texts].filter(Boolean).join('\n\n') || 'email'
  }
}

export class MailingListResolver extends Resolver<string, SolvedMailingList> {
  static readonly type = 'extensions.mail.mailing_list.v1'
  static readonly previewRenderer = markRaw(ContentNewsletterPreview)
  static readonly solvedContentRenderer = markRaw(ContentMailingList)

  override async getPreviewContent(options: ProjectionOptions = {}) {
    return { root: CanonicalMailingListSchema.parse(parseJson(await this.getRawContent(options))) }
  }

  protected async _getSolvedContent(options: ProjectionOptions): Promise<SolvedMailingList> {
    const { root } = await this.getPreviewContent(options)
    const response = await Block.dbApi.from().select().eq('resolver', MailingListResolver.type)
    if (response.error) throw response.error
    const publications = response.data
      .map((row) => Block.parse(row))
      .filter(
        (block) =>
          CanonicalMailingListSchema.parse(parseJson(block.content)).list_id === root.list_id
      )
    const published = await outgoing(publications, ['publishes'])
    const ids = new Set(published.map((edge) => edge.to_))
    const blocks = await blocksById(ids)
    const emails: SolvedMailingList['emails'] = []
    for (const id of ids) {
      const block = blocks.get(id)
      if (block?.resolver === EmailResolver.type) emails.push(emailRecord(block))
    }
    return { root, emails }
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    const { root } = await this.getPreviewContent(options)
    return [...new Set([root.display_name, root.name, root.list_id].filter(Boolean))].join('\n')
  }
}

abstract class NewsletterBodyResolver extends Resolver<string, string> {
  static readonly previewRenderer = markRaw(ContentNewsletterPreview)
  static readonly solvedContentRenderer = markRaw(ContentNewsletterBody)

  override async getRecallTarget(
    match: LexicalRecallMatch,
    targets?: readonly Block[],
    localTargets?: readonly Block[]
  ): Promise<RecallTarget | null> {
    // A batch already resolved ownership, including ambiguous and unavailable results.
    if (targets || localTargets) return null
    const owners = await EmailResolver.findRecallOwners([this]).catch((error: unknown) => {
      console.warn('[Mail] Newsletter owner unavailable', error)
      return null
    })
    const email = owners?.get(this.block.id)
    return email ? emailRecallTarget(email, match) : null
  }
}

export class NewsletterHtmlResolver extends NewsletterBodyResolver {
  static readonly type = NEWSLETTER_HTML

  protected async _getSolvedContent(options: ProjectionOptions): Promise<string> {
    return cleanNewsletterHtml(await this.getRawContent(options))
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    return htmlText(await this.getSolvedContent(options), options.context !== 'lexical')
  }
}

export class NewsletterTextResolver extends NewsletterBodyResolver {
  static readonly type = NEWSLETTER_TEXT

  protected async _getSolvedContent(options: ProjectionOptions): Promise<string> {
    return cleanNewsletterText(await this.getRawContent(options))
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    return this.getSolvedContent(options)
  }
}

abstract class JsonMailResolver<Content> extends Resolver<string, Content> {
  static readonly previewRenderer = markRaw(ContentMailFactPreview)
  static readonly solvedContentRenderer = markRaw(ContentMailFact)
  abstract readonly schema: { parse(value: unknown): Content }

  protected async _getSolvedContent(options: ProjectionOptions): Promise<Content> {
    return this.schema.parse(parseJson(await this.getRawContent(options)))
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    return JSON.stringify(await this.getSolvedContent(options))
  }
}

export class MailboxResolver extends JsonMailResolver<CanonicalMailbox> {
  static readonly type = 'extensions.mail.mailbox.v1'
  readonly schema = CanonicalMailboxSchema
}

export class EmailAddressResolver extends JsonMailResolver<CanonicalEmailAddress> {
  static readonly type = 'extensions.mail.email_address.v1'
  readonly schema = CanonicalEmailAddressSchema
}

export class MailFlagResolver extends JsonMailResolver<CanonicalMailFlag> {
  static readonly type = 'extensions.mail.flag.v1'
  readonly schema = CanonicalMailFlagSchema
}

export class MailMimePartResolver extends AttachmentOwner<SolvedMimePart> {
  static readonly type = 'extensions.mail.mime_part.v1'
  static readonly previewRenderer = markRaw(ContentMimePartPreview)
  static readonly solvedContentRenderer = markRaw(ContentMimePart)

  override async getPreviewContent(options: ProjectionOptions = {}) {
    return { root: CanonicalMimePartSchema.parse(parseJson(await this.getRawContent(options))) }
  }

  protected async read(
    options: ProjectionOptions,
    attachments: Resolver[]
  ): Promise<SolvedMimePart> {
    const { root, child } = await this.readPart(options)
    if (!child) return { root, content: null }
    const Reader = Resolver.getClass(child.resolver)
    const reader = new Reader(child)
    attachments.push(reader)
    return { root, content: await solveBlock(reader, options) }
  }

  async readPart(options: ProjectionOptions) {
    const { root } = await this.getPreviewContent(options)
    const relations = await this.getRelations({
      refresh: options.refresh,
      includeIn: false,
    })
    const link = relations.find((relation) => relation.content === 'content')
    const child = link ? await Block.find(link.to_) : null
    if (child || !options.materializeMissing) return { root, child }

    const delegated = await PeerManager.delegate(MAIL_MIME_PART_MATERIALIZE_CAPABILITY, {
      body: { block: this.block.id },
    })
    const response = PeerProtocolResponseSchema.parse(delegated)
    if (response.status !== 200 || !Object.prototype.hasOwnProperty.call(response, 'body')) {
      throw new Error(`Mail materialization Peer returned HTTP ${response.status}`)
    }
    return { root, child: Block.parse(response.body) }
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    const { root } = await this.getPreviewContent(options)
    return [root.filename, root.description, root.media_type].filter(Boolean).join('\n')
  }
}
