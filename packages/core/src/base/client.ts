import { PostgrestClient } from '@supabase/postgrest-js'
import type { Database, RelationName, RelationRow } from '../database'

export type DatabaseTokenProvider = () => Promise<string>

export interface DatabaseConnection {
  readonly baseUrl: string
  readonly tokenProvider: DatabaseTokenProvider
  readonly authorizeRequest?: (requestUrl: string) => Promise<string>
  readonly fetch?: typeof globalThis.fetch
}

function encodeTransportValue<Value>(value: unknown): Value {
  const encoded = JSON.stringify(value)
  if (encoded === undefined) {
    throw new TypeError('Database write value must be JSON serializable.')
  }
  return JSON.parse(encoded) as Value
}

function normalizePostgrestBaseUrl(value: string): string {
  return value.replace(/\/+$/, '')
}

export class APIError extends Error {
  constructor(
    message: string,
    public status: number,
    public response?: unknown
  ) {
    super(message)
    this.name = 'APIError'
  }
}

export type RawPostgrestRequestOptions = RequestInit & DatabaseConnection & { schema?: 'inkcre' }

export async function rawPostgrestFetch(
  path: string,
  options: RawPostgrestRequestOptions
): Promise<Response> {
  const {
    schema = 'inkcre',
    baseUrl,
    tokenProvider,
    authorizeRequest,
    fetch: fetcher = globalThis.fetch,
    ...init
  } = options
  if (!baseUrl) {
    throw new APIError('PostgREST URL is not configured.', 0)
  }

  const normalizedBaseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  const url = new URL(path.replace(/^\//, ''), normalizedBaseUrl)
  const token = await (authorizeRequest ? authorizeRequest(url.href) : tokenProvider())
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  headers.set('Accept-Profile', schema)
  headers.set('Content-Profile', schema)

  const response = await fetcher(url, { ...init, headers })
  if (!response.ok) {
    const errorResponse = response.clone()
    let details: unknown
    try {
      details = await errorResponse.json()
    } catch {
      details = await response.clone().text()
    }
    throw new APIError(
      `PostgREST request failed with status ${response.status}.`,
      response.status,
      details
    )
  }
  return response
}

export class DatabaseClient<
  Relation extends RelationName,
  DT = RelationRow<Relation>,
> extends PostgrestClient<Database, {}, 'inkcre'> {
  constructor(
    protected relation: Relation,
    protected defSchema: { parse(input: unknown): DT } | undefined,
    connection: DatabaseConnection
  ) {
    const {
      baseUrl,
      tokenProvider,
      authorizeRequest,
      fetch: fetcher = globalThis.fetch,
    } = connection
    const url = new URL(baseUrl)
    if (!['https:', 'http:'].includes(url.protocol)) {
      throw new TypeError('PostgREST URL must use HTTP(S).')
    }
    super(normalizePostgrestBaseUrl(url.href), {
      schema: 'inkcre',
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers)
        const token = await (authorizeRequest
          ? authorizeRequest(input instanceof Request ? input.url : String(input))
          : tokenProvider())
        headers.set('Authorization', `Bearer ${token}`)
        return fetcher(input, { ...init, headers })
      },
    })
  }

  public override from() {
    return super.from(this.relation)
  }

  public insert(value: unknown) {
    const query = this.from()
    return query.insert(encodeTransportValue<Parameters<typeof query.insert>[0]>(value))
  }

  public update(value: unknown) {
    const query = this.from()
    return query.update(encodeTransportValue<Parameters<typeof query.update>[0]>(value))
  }

  public upsert(value: unknown) {
    const query = this.from()
    return query.upsert(encodeTransportValue<Parameters<typeof query.upsert>[0]>(value))
  }

  public first<T = DT>(res: { data: unknown[] | null }, schema?: { parse(input: unknown): T }): T {
    const item = res.data?.[0]
    if (item === undefined) {
      throw new APIError(`Relation ${this.relation} returned no rows.`, 404)
    }
    if (schema) return schema.parse(item)
    if (this.defSchema) return this.defSchema.parse(item) as unknown as T
    return item as T
  }
}
