import { z } from 'zod'
import { Z } from 'zod-class'
import { APIError, DBAPIClient } from '../base/db-api'

export const JobStatus = {
  PENDING: 'pending',
  RUNNING: 'running',
  FINISHED: 'finished',
  FAILED: 'failed',
  TIMED_OUT: 'timed_out',
  ABORTED: 'aborted',
} as const
export type JobStatusValue = (typeof JobStatus)[keyof typeof JobStatus]

export type JobRef = number
export const JobRefSchema = z.number().int()
export type JobTypeRef = string

const JobCursorSchema = z.object({
  created_at: z.iso.datetime({ offset: true }),
  id: JobRefSchema,
})
export type JobCursor = z.infer<typeof JobCursorSchema>
export interface JobListOptions {
  limit?: number
  status?: JobStatusValue | JobStatusValue[]
  type?: JobTypeRef
  source?: number
}

const JsonObjectSchema = z.record(z.string(), z.unknown())

export class JobType extends Z.class({
  id: z.string(),
  description: z.string(),
  parameters_schema: JsonObjectSchema,
  default_timeout_seconds: z.number().int().positive(),
}) {
  static dbApi = new DBAPIClient<'job_types', JobType>('job_types', JobType)

  static async get(id: JobTypeRef): Promise<JobType> {
    return JobType.parse((await this.dbApi.from().select().eq('id', id).single()).data)
  }

  static async getAll(): Promise<JobType[]> {
    return ((await this.dbApi.from().select().throwOnError()).data ?? []).map((item) =>
      JobType.parse(item)
    )
  }
}

export class Job extends Z.class({
  id: JobRefSchema,
  type: z.string(),
  parameters: JsonObjectSchema,
  state: JsonObjectSchema.default(() => ({})),
  abort_requested: z.boolean(),
  timeout_seconds: z.number().int().positive(),
  status: z.enum([
    JobStatus.PENDING,
    JobStatus.RUNNING,
    JobStatus.FINISHED,
    JobStatus.FAILED,
    JobStatus.TIMED_OUT,
    JobStatus.ABORTED,
  ]),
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

  static async getPage(
    options: JobListOptions & { cursor?: JobCursor | null; count?: boolean } = {}
  ) {
    const size = z
      .number()
      .int()
      .positive()
      .parse(options.limit ?? 20)
    let query = this.dbApi
      .from()
      .select('*', options.count ? { count: 'exact' } : {})
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(size + 1)
    if (options.type) query = query.eq('type', options.type)
    if (options.source !== undefined)
      query = query.contains('parameters', { source: options.source })
    if (typeof options.status === 'string') query = query.eq('status', options.status)
    if (Array.isArray(options.status)) query = query.in('status', options.status)
    if (options.cursor) {
      const { created_at, id } = JobCursorSchema.parse(options.cursor)
      query = query.or(`created_at.lt.${created_at},and(created_at.eq.${created_at},id.lt.${id})`)
    }
    const { data, count } = await query.throwOnError()
    const rows = data ?? []
    // Keep database precision for the cursor before Job converts timestamps into Dates.
    const nextCursor = rows.length > size ? JobCursorSchema.parse(rows[size - 1]) : null
    return { jobs: rows.slice(0, size).map((item) => Job.parse(item)), nextCursor, count }
  }

  static async getAll(options: JobListOptions = {}): Promise<Job[]> {
    const jobs: Job[] = []
    let cursor: JobCursor | null = null
    const target = options.limit ?? Infinity
    while (jobs.length < target) {
      const page = await this.getPage({
        ...options,
        cursor,
        limit: Math.min(target - jobs.length, 100),
      })
      jobs.push(...page.jobs)
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    return jobs
  }

  static getBySource(source: number, limit?: number): Promise<Job[]> {
    return this.getAll({ source, limit })
  }

  static async getSourceOverview(source: number, limit = 1) {
    const page = await this.getPage({ source, limit, count: true })
    const active = [JobStatus.PENDING, JobStatus.RUNNING]
    let open = page.jobs.find((job) => !Job.isTerminal(job.status))
    if (!open && page.nextCursor) [open] = await this.getAll({ source, status: active, limit: 1 })
    return { ...page, open }
  }

  static isTerminal(status: string): boolean {
    const terminal: readonly string[] = [
      JobStatus.FINISHED,
      JobStatus.FAILED,
      JobStatus.TIMED_OUT,
      JobStatus.ABORTED,
    ]
    return terminal.includes(status)
  }

  get isTerminal(): boolean {
    return Job.isTerminal(this.status)
  }
}
