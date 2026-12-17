import { ref, shallowReactive, toRaw, type Component, type Ref } from 'vue'
import type { Block } from '../block'
import type { Relation } from '../relation'
import type { LexicalRecallMatch, LexicalRetrievalMatch } from '../../lexical-retrieval/main'
import {
  DuplicateResolverRegistrationError,
  type ProjectionOptions,
  UnknownResolverError,
} from './contracts'

export interface ResolverContentState {
  status: 'idle' | 'loading' | 'success' | 'error'
  error: Error | null
}

export interface RecallTarget {
  block: Block
  label: string
  description: string
  excerpt: string
}

export interface SolvedContentRendererProps<
  SolvedContentT = any,
  ResolverT extends Resolver<any, SolvedContentT> = Resolver<any, SolvedContentT>,
> {
  resolver: ResolverT
  solvedContent: SolvedContentT
}

export interface ResolverClass {
  new (block: Block, relations?: Relation[]): Resolver
  readonly type: string
  /** Map matching parts to unambiguous reading targets owned by this resolver. */
  findRecallOwners?(matches: readonly LexicalRetrievalMatch[]): Promise<Map<number, Block>>
  previewRenderer: Component
  solvedContentRenderer: Component
}

/**
 * Base class for resolver implementations with Block, Relation, and Storage integration.
 * Provides common functionality: lazy-loading, caching, state management, and DB access.
 *
 * This class merges the protocol-level BaseResolver with info-base-specific DB integration.
 *
 * Subclasses must:
 * - Set static `type`, `previewRenderer`, and `solvedContentRenderer`
 * - Override `_getSolvedContent()` for content transformation
 *
 * @template RawContentT - The type of raw content from storage
 * @template SolvedContentT - The type of content after processing
 */
export abstract class Resolver<RawContentT = unknown, SolvedContentT = RawContentT> {
  static readonly type: string

  static solvedContentRenderer: Component

  static previewRenderer: Component

  private static readonly resolverClasses = shallowReactive(new Map<string, ResolverClass>())
  static register(type: string, resolverClass: ResolverClass): void {
    if (resolverClass.type !== type) {
      throw new TypeError(
        `Resolver class ${resolverClass.name} declares ${resolverClass.type}, not ${type}.`
      )
    }
    if (!resolverClass.previewRenderer || !resolverClass.solvedContentRenderer) {
      throw new TypeError(
        `Resolver class ${resolverClass.name} must declare previewRenderer and solvedContentRenderer.`
      )
    }
    const existing = this.resolverClasses.get(type)
    if (existing === resolverClass) return
    if (existing) {
      throw new DuplicateResolverRegistrationError(type, existing.name, resolverClass.name)
    }
    this.resolverClasses.set(type, resolverClass)
  }

  static unregister(type: string, resolverClass: ResolverClass): boolean {
    if (this.resolverClasses.get(type) !== resolverClass) return false
    this.resolverClasses.delete(type)
    return true
  }

  /** Track just this ID when a view is waiting for a resolver to be registered. */
  static findClass(type: string): ResolverClass | undefined {
    return this.resolverClasses.get(type)
  }

  static getClass(type: string): ResolverClass {
    // A strict lookup snapshots the class. Existing renderers must not rebind on unregister.
    const resolverClass = toRaw(this.resolverClasses).get(type)
    if (!resolverClass) throw new UnknownResolverError(type)
    return resolverClass
  }

  static async collectRecallOwners(matches: readonly LexicalRetrievalMatch[]) {
    const owners = new Map<number, Block | null>()
    if (!matches.length) return owners
    const readers = [...this.resolverClasses.values()].filter(
      (reader) => 'findRecallOwners' in reader
    )
    const claims = await Promise.all(
      readers.map((reader) => reader.findRecallOwners!(matches))
    ).catch((error: unknown) => {
      // The optional ownership lookup cannot make raw search results unavailable.
      console.warn('[Recall] Reading targets unavailable', error)
      return []
    })
    for (const claim of claims) {
      for (const [part, owner] of claim) {
        // Conflicting reading targets leave the original evidence directly accessible.
        if (owners.has(part) && owners.get(part)?.id !== owner.id) owners.set(part, null)
        else owners.set(part, owner)
      }
    }
    return owners
  }

  static matchMediaType(mediaType: string | null | undefined): string | null {
    if (mediaType == null) return null
    const normalized = mediaType.split(';', 1)[0]!.trim().toLowerCase()
    if (
      !normalized ||
      ['application/octet-stream', 'binary/octet-stream', 'application/binary'].includes(normalized)
    ) {
      return null
    }

    const exact: Record<string, string> = {
      'text/plain': 'core.text.v1',
      'text/markdown': 'core.markdown.v1',
      'text/html': 'core.html.v1',
      'application/xhtml+xml': 'core.html.v1',
      'application/pdf': 'core.pdf.v1',
      'application/epub+zip': 'core.epub.v1',
      'application/zip': 'core.zip.v1',
      'application/x-zip-compressed': 'core.zip.v1',
    }
    const family: Record<string, string> = {
      image: 'core.image.v1',
      audio: 'core.audio.v1',
      video: 'core.video.v1',
    }
    const resolverId = exact[normalized] ?? family[normalized.split('/', 1)[0]!]
    return resolverId && this.resolverClasses.has(resolverId) ? resolverId : null
  }

  readonly block: Block
  protected _relations: Relation[] | null

  readonly solvedContentState: Ref<ResolverContentState> = ref({
    status: 'idle',
    error: null,
  })
  declare protected _solvedContent: SolvedContentT
  private _hasSolvedContent = false

  /**
   * Create a resolver instance for a block.
   * @param block - The block to resolve
   * @param relations - Optional pre-loaded relations (lazy-loads if not provided)
   */
  constructor(block: Block, relations?: Relation[]) {
    this.block = block as Block
    this._relations = relations ?? null
  }

  /**
   * Get relations for this block (lazy-loaded from database).
   * @param options.force - Force reload relations from database
   * @param options.includeIn - Include relations where block is to_ (incoming relations)
   * @param options.includeOut - Include relations where block is from_ (outgoing relations)
   */
  async getRelations(
    options: { refresh?: boolean; includeIn?: boolean; includeOut?: boolean } = {}
  ): Promise<Relation[]> {
    const { refresh = false, includeIn = true, includeOut = true } = options

    if (this._relations === null || refresh) {
      const { Relation } = await import('../relation')
      this._relations = (await Relation.getByBlock(this.block.id)) as Relation[]
    }

    if (!includeIn || !includeOut) {
      return this._relations!.filter((rel) => {
        const isIncoming = rel.to_ === this.block.id
        const isOutgoing = rel.from_ === this.block.id
        if (includeIn && isIncoming) return true
        if (includeOut && isOutgoing) return true
        return false
      })
    }

    return this._relations as Relation[]
  }

  async getRawContent(options: Pick<ProjectionOptions, 'refresh'> = {}): Promise<RawContentT> {
    return this.block.getHydratedContent(options) as Promise<RawContentT>
  }

  async getSolvedContent(options: ProjectionOptions = {}): Promise<SolvedContentT> {
    if (this._hasSolvedContent && !options.refresh) {
      return this._solvedContent
    }
    if (this.solvedContentState.value.status === 'loading') {
      throw new Error('Content is already loading')
    }
    try {
      this.solvedContentState.value.status = 'loading'
      this.solvedContentState.value.error = null
      this._solvedContent = await this._getSolvedContent(options)
      this._hasSolvedContent = true
      this.solvedContentState.value.status = 'success'
      return this._solvedContent
    } catch (error) {
      this.solvedContentState.value.status = 'error'
      this.solvedContentState.value.error =
        error instanceof Error ? error : new Error(String(error))
      throw error
    }
  }

  protected _getSolvedContent(options: ProjectionOptions): Promise<SolvedContentT> {
    return this.getRawContent(options) as unknown as Promise<SolvedContentT>
  }

  abstract getText(options?: ProjectionOptions): Promise<string | null>

  /** With Peer-selected targets, evidence Blocks carry only their identity. */
  async getRecallTarget(
    _match: LexicalRecallMatch,
    _targets?: readonly Block[]
  ): Promise<RecallTarget | null> {
    return null
  }

  async dispose(): Promise<void> {}
}
