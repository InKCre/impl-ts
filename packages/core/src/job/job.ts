import { z } from 'zod'
import { Z } from 'zod-class'
import { APIError, DBAPIClient } from '../base/db-api'

const activeStatuses = {
  PENDING: 'pending',
  RUNNING: 'running',
} as const
const terminalStatuses = {
  FINISHED: 'finished',
  FAILED: 'failed',
  TIMED_OUT: 'timed_out',
  ABORTED: 'aborted',
} as const
const terminalValues = new Set<string>(Object.values(terminalStatuses))

export const JobStatus = { ...activeStatuses, ...terminalStatuses } as const
export type JobStatusValue = (typeof JobStatus)[keyof typeof JobStatus]

export type JobRef = number
export const JobRefSchema = z.number().int()
export type JobTypeRef = string

const JsonObjectSchema = z.record(z.string(), z.unknown())

export class JobType extends Z.class({
  id: z.string(),
  description: z.string(),
  parameters_schema: JsonObjectSchema,
  default_timeout_seconds: z.number().int().positive(),
}) {
  static dbApi = new DBAPIClient<'job_types', JobType>('job_types', JobType)

  static async get(id: JobTypeRef): Promise<JobType> {
    return JobType.parse(
      (await this.dbApi.from().select().eq('id', id).single().throwOnError()).data
    )
  }

  static async getAll(): Promise<JobType[]> {
    return (await this.dbApi.from().select().throwOnError()).data.map((item) => JobType.parse(item))
  }
}

export class Job extends Z.class({
  id: JobRefSchema,
  type: z.string(),
  parameters: JsonObjectSchema,
  state: JsonObjectSchema.default(() => ({})),
  abort_requested: z.boolean(),
  timeout_seconds: z.number().int().positive(),
  status: z.enum(Object.values(JobStatus)),
  submission_traceparent: z.string().nullable().default(null),
  submission_tracestate: z.string().nullable().default(null),
  created_at: z.coerce.date(),
  started_at: z.coerce.date().nullable(),
  closed_at: z.coerce.date().nullable(),
}) {
  static dbApi = new DBAPIClient<'jobs', Job>('jobs', Job)

  static async get(id: JobRef): Promise<Job> {
    const { data } = await this.dbApi.from().select().eq('id', id).maybeSingle().throwOnError()
    if (!data) throw new APIError(`Job #${id} was not found.`, 404)
    return Job.parse(data)
  }

  static async getAll(
    options: {
      limit?: number
      status?: JobStatusValue | JobStatusValue[]
      type?: JobTypeRef
      source?: number
    } = {}
  ): Promise<Job[]> {
    let query = this.dbApi
      .from()
      .select()
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(options.limit ?? 20)
    if (options.source !== undefined)
      query = query.contains('parameters', { source: options.source })
    if (options.type) query = query.eq('type', options.type)
    if (typeof options.status === 'string') query = query.eq('status', options.status)
    if (Array.isArray(options.status)) query = query.in('status', options.status)
    return (await query.throwOnError()).data.map((item) => Job.parse(item))
  }

  /** Return recent jobs, optionally appending the active job if it fell outside that window. */
  static async getBySource(
    source: number,
    limit = 20,
    { includeActive = false } = {}
  ): Promise<Job[]> {
    const recent = await this.getAll({ source, limit })
    if (!includeActive || recent.length < limit || recent.some((job) => !job.isTerminal))
      return recent
    const active = await this.getAll({
      source,
      status: Object.values(activeStatuses),
      limit: 1,
    })
    return recent.concat(active)
  }

  static isTerminal(status: string): boolean {
    return terminalValues.has(status)
  }

  get isTerminal(): boolean {
    return Job.isTerminal(this.status)
  }
}
