import { parse as parseSemVer } from 'semver'
import type { Component } from 'vue'
import { z } from 'zod'
import { APIError, DBAPIClient } from '../base'
import { DatabaseClient } from '../base/client'
import { MetaConfigSchema, type MetaConfig } from '../config'
import { signDatabaseToken } from '../auth'
import type { Json } from '../database'

const EXTENSION_NAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/
const GITHUB_REPOSITORY_PATTERN =
  /^https:\/\/github\.com\/([a-z0-9][a-z0-9-]*)\/([a-z0-9_.-]+?)(?:\.git)?\/?$/i

export function normalizeExtensionSourceRepository(value: string): string {
  const match = GITHUB_REPOSITORY_PATTERN.exec(value.trim())
  if (!match || match[2] === '.' || match[2] === '..')
    throw new Error('Enter a GitHub repository URL such as https://github.com/owner/repository.')
  return `https://github.com/${match[1]}/${match[2]}`
}

export const ExtensionNameSchema = z
  .string()
  .refine((value) => EXTENSION_NAME_PATTERN.test(value), {
    error: 'Extension name must be one canonical lowercase ASCII namespace/name pair.',
  })

export const ExtensionVersionSchema = z.string().refine(
  (value) => {
    const parsed = parseSemVer(value)
    return parsed !== null && parsed.version === value && parsed.build.length === 0
  },
  { error: 'Extension version must be strict SemVer without build metadata.' }
)

export const NativeDistributionSchema = z.string().min(1)
export type NativeDistribution = z.infer<typeof NativeDistributionSchema>

/** Shared identity and configuration; native versions belong to individual Peers. */
export const InstalledExtensionSchema = z.object({
  name: ExtensionNameSchema,
  nickname: z.string().nullable(),
  config: z.record(z.string(), z.unknown()).default({}),
})
export const InstallExtensionInputSchema = z.object({
  name: ExtensionNameSchema,
  version: ExtensionVersionSchema,
})
export type InstalledExtension = z.infer<typeof InstalledExtensionSchema>
export type InstallExtensionInput = z.infer<typeof InstallExtensionInputSchema>
export interface ExtensionModelInstallInput {
  name: string
  nickname: string
}

const ExtensionInstallationSchema = z.object({
  distribution: NativeDistributionSchema.nullable(),
  version: ExtensionVersionSchema,
  source_repository: z.string().nullable(),
  enabled: z.boolean(),
  config_schema: z.record(z.string(), z.unknown()).nullable(),
})
type ExtensionInstallation = z.infer<typeof ExtensionInstallationSchema>
const ExtensionPeerIdSchema = z.uuid().toLowerCase()
const ExtensionInstallationsSchema = z.object({
  name: ExtensionNameSchema,
  installations: z.record(ExtensionPeerIdSchema, ExtensionInstallationSchema),
})

export const ExtensionParticipationSchema = ExtensionInstallationSchema.extend({
  name: ExtensionNameSchema,
  peer_id: ExtensionPeerIdSchema,
  source_repository: ExtensionInstallationSchema.shape.source_repository.optional(),
})
export type ExtensionParticipation = z.infer<typeof ExtensionParticipationSchema>
export const ExtensionRuntimeStatusSchema = ExtensionParticipationSchema.omit({
  version: true,
}).extend({
  version: ExtensionVersionSchema.nullable(),
  supported_distributions: z.array(NativeDistributionSchema),
  loaded_version: ExtensionVersionSchema.nullable(),
  running: z.boolean(),
  restart_required: z.boolean(),
  operation: z.string().nullable(),
  error: z.string().nullable(),
})
export type ExtensionRuntimeStatus = z.infer<typeof ExtensionRuntimeStatusSchema>

const EXTENSION_PROJECTION = 'name,nickname,config' as const
const INSTALLATIONS_PROJECTION = 'name,installations' as const
const SELECTION_CHANGED = 'The Peer selection changed; refresh and retry.'

export class ExtensionPersistenceError extends Error {
  constructor(operation: string, cause?: unknown) {
    super(
      `Extension state ${operation} failed${cause instanceof Error ? `: ${cause.message}` : ''}.`
    )
    this.name = 'ExtensionPersistenceError'
  }
}

export class ExtensionModel implements InstalledExtension {
  static readonly #dbApi = new DBAPIClient<'extensions'>('extensions')
  readonly name: string
  readonly nickname: string | null
  readonly config: Record<string, unknown>

  constructor(row: InstalledExtension) {
    const parsed = InstalledExtensionSchema.parse(row)
    this.name = parsed.name
    this.nickname = parsed.nickname
    this.config = parsed.config
  }

  static async list(): Promise<ExtensionModel[]> {
    const response = await this.#dbApi.from().select(EXTENSION_PROJECTION).order('name')
    assertSuccess(response, 'list')
    return InstalledExtensionSchema.array()
      .parse(response.data ?? [])
      .map(this.fromRow)
  }

  static async get(name: string): Promise<ExtensionModel | null> {
    const response = await this.#dbApi
      .from()
      .select(EXTENSION_PROJECTION)
      .eq('name', name)
      .maybeSingle()
    assertSuccess(response, 'read')
    return response.data === null ? null : this.fromRow(response.data)
  }

  static async install(input: ExtensionModelInstallInput): Promise<ExtensionModel> {
    const name = ExtensionNameSchema.parse(input.name)
    const existing = await this.get(name)
    if (existing) return existing
    // A competing Peer can create the shared identity; never overwrite its configuration.
    const response = await this.#dbApi
      .from()
      .upsert(
        { name, nickname: input.nickname, config: {}, state: {} },
        { onConflict: 'name', ignoreDuplicates: true }
      )
    assertSuccess(response, 'install')
    const installed = await this.get(name)
    if (!installed) throw new ExtensionPersistenceError('install')
    return installed
  }

  async updateConfig(config: Record<string, unknown>): Promise<ExtensionModel> {
    const response = await ExtensionModel.#dbApi
      .update({ config })
      .eq('name', this.name)
      .select(EXTENSION_PROJECTION)
      .single()
    assertSuccess(response, 'update config')
    return ExtensionModel.fromRow(response.data)
  }

  async uninstall(): Promise<void> {
    const response = await ExtensionModel.#dbApi
      .from()
      .delete()
      .eq('name', this.name)
      .eq('installations', '{}')
      .select('name')
    assertSuccess(response, 'uninstall')
    if (response.data?.length !== 1) {
      throw new ExtensionPersistenceError(
        'uninstall',
        new Error('Remove every Peer participation before deleting the shared Extension.')
      )
    }
  }

  private static fromRow(this: void, row: unknown): ExtensionModel {
    return new ExtensionModel(InstalledExtensionSchema.parse(row))
  }
}

/** One exact native selection. Runtime facts are obtained from the hosting Peer. */
export class ExtensionParticipationModel implements ExtensionParticipation {
  static readonly #dbApi = new DBAPIClient<'extensions'>('extensions')

  readonly name: string
  readonly peer_id: string
  readonly distribution: NativeDistribution | null
  readonly version: string
  readonly source_repository?: string | null
  readonly enabled: boolean
  readonly config_schema: Record<string, unknown> | null

  constructor(row: ExtensionParticipation) {
    const parsed = ExtensionParticipationSchema.parse(row)
    this.name = parsed.name
    this.peer_id = parsed.peer_id
    this.distribution = parsed.distribution
    this.version = parsed.version
    this.source_repository = parsed.source_repository
    this.enabled = parsed.enabled
    this.config_schema = parsed.config_schema
  }

  static async list(peerId?: string): Promise<ExtensionParticipationModel[]> {
    let query = this.#dbApi.from().select(INSTALLATIONS_PROJECTION).order('name')
    const selected = peerId === undefined ? undefined : ExtensionPeerIdSchema.parse(peerId)
    if (selected !== undefined) query = query.contains('installations', { [selected]: {} })
    const response = await query
    assertSuccess(response, 'list participation')
    return ExtensionInstallationsSchema.array()
      .parse(response.data ?? [])
      .flatMap(({ name, installations }) =>
        Object.entries(installations)
          .filter(([id]) => selected === undefined || id === selected)
          .map(
            ([id, installation]) =>
              new ExtensionParticipationModel({ ...installation, name, peer_id: id })
          )
      )
  }

  static async get(peerId: string, name: string): Promise<ExtensionParticipationModel | null> {
    const row = await this.#read(this.#dbApi, peerId, name, 'read participation')
    return row === null ? null : new ExtensionParticipationModel(row)
  }

  /** Read a selection snapshot from the original connection, without creating a cross-connection mutator. */
  static async readForConnection(
    meta: MetaConfig,
    peerId: string,
    name: string
  ): Promise<ExtensionParticipation | null> {
    const exact = MetaConfigSchema.parse(meta)
    const database = new DatabaseClient('extensions', undefined, {
      baseUrl: exact.INKCRE_PGREST_URL,
      tokenProvider: () => signDatabaseToken(exact.INKCRE_JWT_SECRET),
    })
    return this.#read(database, peerId, name, 'observe selection')
  }

  static async #read(
    database: DatabaseClient<'extensions'>,
    peerId: string,
    name: string,
    operation: string
  ): Promise<ExtensionParticipation | null> {
    const id = ExtensionPeerIdSchema.parse(peerId)
    const response = await database
      .from()
      .select(INSTALLATIONS_PROJECTION)
      .eq('name', name)
      .maybeSingle()
    assertSuccess(response, operation)
    if (response.data === null) return null
    const row = ExtensionInstallationsSchema.parse(response.data)
    const installation = row.installations[id]
    return installation ? { ...installation, name: row.name, peer_id: id } : null
  }

  static async select(input: {
    peerId: string
    name: string
    distribution: NativeDistribution
    version: string
    expectedVersion?: string
    expectedSourceRepository?: string | null
    sourceRepository?: string | null
  }): Promise<ExtensionParticipationModel> {
    const name = ExtensionNameSchema.parse(input.name)
    const peerId = ExtensionPeerIdSchema.parse(input.peerId)
    const distribution = NativeDistributionSchema.parse(input.distribution)
    const version = ExtensionVersionSchema.parse(input.version)
    const existing = await this.get(peerId, name)
    const sourceRepository =
      typeof input.sourceRepository === 'string'
        ? normalizeExtensionSourceRepository(input.sourceRepository)
        : input.sourceRepository === null
          ? null
          : (existing?.source_repository ?? null)
    const selection = { distribution, version, source_repository: sourceRepository }
    const operation = 'select version'
    if (!existing) {
      if (input.expectedVersion !== undefined || input.expectedSourceRepository !== undefined)
        throw new ExtensionPersistenceError(
          operation,
          new Error('The previous selection no longer exists.')
        )
      return this.#patch(
        name,
        peerId,
        { ...selection, config_schema: null, enabled: false },
        null,
        operation
      )
    }
    const expected = existing.#selection
    if (
      (input.expectedVersion !== undefined && expected.version !== input.expectedVersion) ||
      (input.expectedSourceRepository !== undefined &&
        expected.source_repository !== input.expectedSourceRepository)
    ) {
      throw new ExtensionPersistenceError(operation, new Error(SELECTION_CHANGED))
    }
    if (
      expected.distribution === selection.distribution &&
      expected.version === selection.version &&
      expected.source_repository === selection.source_repository
    )
      return existing

    return this.#patch(name, peerId, { ...selection, config_schema: null }, expected, operation)
  }

  async setEnabled(enabled: boolean): Promise<ExtensionParticipationModel> {
    return ExtensionParticipationModel.#patch(
      this.name,
      this.peer_id,
      { enabled },
      this.#selection,
      enabled ? 'enable Peer' : 'disable Peer'
    )
  }

  async updateConfigSchema(
    config_schema: Record<string, unknown> | null
  ): Promise<ExtensionParticipationModel> {
    return ExtensionParticipationModel.#patch(
      this.name,
      this.peer_id,
      { config_schema },
      this.#selection,
      'update config schema'
    )
  }

  async remove(): Promise<void> {
    await ExtensionParticipationModel.#patch(
      this.name,
      this.peer_id,
      null,
      { ...this.#selection, enabled: false },
      'remove participation',
      'Disable this Peer or refresh its selection first.'
    )
  }

  get #selection() {
    return {
      distribution: this.distribution,
      version: this.version,
      source_repository: this.source_repository ?? null,
    }
  }

  static async #patch(
    name: string,
    peerId: string,
    patch: Partial<ExtensionInstallation> | null,
    expected: Partial<ExtensionInstallation> | null,
    operation: string,
    conflict = SELECTION_CHANGED
  ): Promise<ExtensionParticipationModel> {
    const response = await this.#dbApi.rpc('patch_extension_installation', {
      p_name: name,
      p_peer_id: peerId,
      p_patch: patch as Json,
      p_expected: expected as Json,
    })
    assertSuccess(response, operation)
    if (response.data === null) throw new ExtensionPersistenceError(operation, new Error(conflict))
    const installation = ExtensionInstallationSchema.parse(response.data)
    return new ExtensionParticipationModel({ ...installation, name, peer_id: peerId })
  }
}

function assertSuccess(response: { error?: { message: string } | null }, operation: string): void {
  if (response.error)
    throw new ExtensionPersistenceError(
      operation,
      new APIError(response.error.message, 0, response.error)
    )
}

/** Setup UI contributed by one already-running Web Extension. */
export interface ExtensionSetupContribution {
  component: Component
}

/** Default export exposed by a Web Extension's native Module Federation Remote. */
export interface ExtensionModule {
  initialize?(): Promise<void>
  activate?(): Promise<void>
  deactivate?(): Promise<void>
  dispose?(): Promise<void>
  setup?: ExtensionSetupContribution
}
