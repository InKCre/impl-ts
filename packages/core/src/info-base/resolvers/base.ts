import { ref, shallowReactive, toRaw, type Component, type Ref } from 'vue'
import type { Block } from '../block'
import type { Relation } from '../relation'
import type { LexicalRecallMatch, LexicalRetrievalMatch } from '../../lexical-retrieval/main'
import {
  DuplicateResolverRegistrationError,
  type ProjectionOptions,
  UnknownResolverError,
} from './contracts'

export type ResolverContentState =
  | { status: 'idle' | 'loading' | 'success'; error: null }
  | { status: 'error'; error: Error }

export interface RecallTarget {
  block: Block
  label: string
  description: string
  excerpt: string
}

export interface SolvedContentRendererProps<
  SolvedContentT = unknown,
  ResolverT extends Resolver<unknown, SolvedContentT> = Resolver<unknown, SolvedContentT>,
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
    if (!mediaType) return null
    const normalized = mediaType.split(';', 1)[0]!.trim().toLowerCase()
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

  protected get resolverId(): string {
    return (this.constructor as typeof Resolver).type
  }

  readonly block: Block
  protected _relations: Relation[] | null

  readonly solvedContentState: Ref<ResolverContentState> = ref({
    status: 'idle',
    error: null,
  })
  declare protected _solvedContent: SolvedContentT
  private _hasSolvedContent = false
  private pendingRead?: Promise<SolvedContentT>

  constructor(block: Block, relations?: Relation[]) {
    this.block = block
    this._relations = relations ?? null
  }

  async getRelations(
    options: { refresh?: boolean; includeIn?: boolean; includeOut?: boolean } = {}
  ): Promise<Relation[]> {
    const { refresh = false, includeIn = true, includeOut = true } = options

    if (!includeIn && !includeOut) return []
    const endpoint = includeIn && includeOut ? 'both' : includeOut ? 'from_' : 'to_'
    if (!refresh && this._relations) {
      return endpoint === 'both'
        ? this._relations
        : this._relations.filter((relation) => relation[endpoint] === this.block.id)
    }

    const { Relation } = await import('../relation')
    const relations = await Relation.getByBlock(this.block.id, endpoint)
    if (endpoint === 'both') this._relations = relations
    else if (refresh) this._relations = null
    return relations
  }

  async getRawContent(options: Pick<ProjectionOptions, 'refresh'> = {}): Promise<RawContentT> {
    return this.block.getHydratedContent(options) as Promise<RawContentT>
  }

  /** Optional, read-only input for previewRenderer. Hosts without this hook pass full content.
   * Keep preview data out of the solved-content cache and accept both shapes when rendering.
   */
  getPreviewContent?(): Promise<unknown>

  async getSolvedContent(options: ProjectionOptions = {}): Promise<SolvedContentT> {
    if (this._hasSolvedContent && !options.refresh) {
      return this._solvedContent
    }
    // Several previews can reference the same body. Never join a refresh, a request
    // to fetch missing content, or a lexical projection to a normal read.
    const readOnly =
      !options.refresh && !options.materializeMissing && options.context !== 'lexical'
    if (this.solvedContentState.value.status === 'loading') {
      if (readOnly && this.pendingRead) return this.pendingRead
      throw new Error('Content is already loading')
    }
    try {
      this.solvedContentState.value = { status: 'loading', error: null }
      const content = this._getSolvedContent(options)
      if (readOnly) this.pendingRead = content
      this._solvedContent = await content
      this._hasSolvedContent = true
      this.solvedContentState.value = { status: 'success', error: null }
      return this._solvedContent
    } catch (error) {
      this.solvedContentState.value = {
        status: 'error',
        error: error instanceof Error ? error : new Error(String(error)),
      }
      throw error
    } finally {
      this.pendingRead = undefined
    }
  }

  protected _getSolvedContent(options: ProjectionOptions): Promise<SolvedContentT> {
    return this.getRawContent(options) as unknown as Promise<SolvedContentT>
  }

  abstract getText(options?: ProjectionOptions): Promise<string | null>

  /** Peer targets keep their selected owners and may carry identity-only evidence.
   * Local batches pass their reading candidates separately so older readers can still
   * distinguish local evidence from Peer-selected groups. */
  async getRecallTarget(
    _match: LexicalRecallMatch,
    _targets?: readonly Block[],
    _localTargets?: readonly Block[]
  ): Promise<RecallTarget | null> {
    return null
  }

  async dispose(): Promise<void> {}
}
