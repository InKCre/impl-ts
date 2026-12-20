import {
  observeOperation,
  emitJobEvent,
  SpanStatusCode,
  captureSubmission,
  submissionLinks,
  ROOT_CONTEXT,
  type Context,
} from '../obsrv/telemetry'
import type { z } from 'zod'
import { configStore } from '../config'
import { Job, JobStatus, JobType, type JobRef, type JobTypeRef } from './job'

export interface JobHandler<Parameters extends z.ZodType = z.ZodType> {
  parameters: Parameters
  canHandle(parameters: z.output<Parameters>): boolean | Promise<boolean>
  handle(job: Job, parameters: z.output<Parameters>, signal: AbortSignal): Promise<void>
}

export class DuplicateJobHandlerError extends Error {}

type Admission =
  | { kind: 'cancelled' }
  | { kind: 'invalid'; error: z.ZodError }
  | { kind: 'ready'; handler: JobHandler; parameters: unknown }

function finalStatus(signal: AbortSignal, status: 'finished' | 'failed') {
  if (!signal.aborted) return status
  return signal.reason === JobStatus.TIMED_OUT ? JobStatus.TIMED_OUT : JobStatus.ABORTED
}

const outcomes = {
  [JobStatus.FINISHED]: 'success',
  [JobStatus.ABORTED]: 'cancelled',
  [JobStatus.TIMED_OUT]: 'timeout',
  [JobStatus.FAILED]: 'error',
  [JobStatus.PENDING]: 'error',
  [JobStatus.RUNNING]: 'error',
} as const

export class JobManager {
  private static handlers = new Map<JobTypeRef, JobHandler>()
  private static admissions = new Map<JobRef, Promise<boolean>>()
  private static active = new Map<JobRef, AbortController>()
  private static worker: ReturnType<typeof setInterval> | null = null
  private static abortWatcher: ReturnType<typeof setInterval> | null = null
  private static workerIntervalMilliseconds: number | null = null
  private static accepting = true

  static registerHandler<Parameters extends z.ZodType>(
    type: JobTypeRef,
    handler: JobHandler<Parameters>
  ): void {
    const existing = this.handlers.get(type)
    if (existing === handler) return
    if (existing) throw new DuplicateJobHandlerError(`Job type ${type} already has a handler`)
    this.handlers.set(type, handler)
  }

  static unregisterHandler(type: JobTypeRef): void {
    this.handlers.delete(type)
  }

  static async create(
    type: JobTypeRef,
    parameters: Record<string, unknown>,
    timeoutSeconds?: number,
    parent?: Context
  ): Promise<Job> {
    const connection = configStore.metaConfig
    return observeOperation(
      'job.submit',
      async (active, span) => {
        const jobType = await JobType.get(type)
        const handler = this.handlers.get(type)
        const normalized = handler ? handler.parameters.parse(parameters) : parameters
        const timeout = timeoutSeconds ?? jobType.default_timeout_seconds
        if (!Number.isInteger(timeout) || timeout <= 0) {
          throw new TypeError('Job timeout must be a positive number of seconds')
        }
        if (connection !== configStore.metaConfig) {
          throw new Error('The connection changed before the Job could be submitted')
        }
        const result = await Job.dbApi
          .insert({
            type,
            parameters: normalized,
            timeout_seconds: timeout,
            state: {},
            ...captureSubmission(active),
          })
          .select()
          .single()
          .throwOnError()
        const job = Job.parse(result.data)
        span?.setAttribute('inkcre.job.id', job.id)
        emitJobEvent('job.submitted', job.id, active)
        return job
      },
      {},
      parent
    )
  }

  private static async prepare(job: Job): Promise<Admission | null> {
    if (job.abort_requested) return { kind: 'cancelled' }
    const handler = this.handlers.get(job.type)
    if (!handler) return null
    const parsed = handler.parameters.safeParse(job.parameters)
    if (!parsed.success) return { kind: 'invalid', error: parsed.error }
    if (!(await handler.canHandle(parsed.data))) return null
    return { kind: 'ready', handler, parameters: parsed.data }
  }

  private static async claim(job: Job): Promise<Job | null> {
    const result = await Job.dbApi
      .update({ status: JobStatus.RUNNING })
      .eq('id', job.id)
      .eq('status', JobStatus.PENDING)
      .select()
      .maybeSingle()
      .throwOnError()
    return result.data ? Job.parse(result.data) : null
  }

  private static async close(job: Job, status: Job['status']): Promise<void> {
    const result = await Job.dbApi
      .update({ status, state: job.state })
      .eq('id', job.id)
      .eq('status', JobStatus.RUNNING)
      .select('id')
      .throwOnError()
    if (result.data.length) job.status = status
  }

  static run(id: JobRef): Promise<boolean> {
    if (!this.accepting || this.admissions.has(id)) return Promise.resolve(false)
    const completion = this.runAdmitted(id).finally(() => this.admissions.delete(id))
    this.admissions.set(id, completion)
    return completion
  }

  private static async runAdmitted(id: JobRef): Promise<boolean> {
    const candidate = await Job.get(id)
    if (!this.accepting || candidate.status !== JobStatus.PENDING) return false
    const admission = await this.prepare(candidate)
    if (!this.accepting || !admission) return false
    const claimed = await this.claim(candidate)
    if (!claimed) return false
    await this.observeExecution(claimed, admission)
    return true
  }

  private static async observeExecution(claimed: Job, admission: Admission): Promise<void> {
    await observeOperation(
      'job.execute',
      async (active, span, result) => {
        emitJobEvent('job.started', claimed.id, active)
        await this.execute(claimed, admission)
        result.outcome = outcomes[claimed.status]
        span?.setAttribute('inkcre.job.status', claimed.status)
        if (claimed.status === JobStatus.FAILED || claimed.status === JobStatus.TIMED_OUT)
          span?.setStatus({ code: SpanStatusCode.ERROR })
        if (claimed.isTerminal) emitJobEvent('job.closed', claimed.id, active, claimed.status)
      },
      { ...submissionLinks(claimed), attributes: { 'inkcre.job.id': claimed.id } },
      ROOT_CONTEXT
    )
  }

  private static async execute(claimed: Job, admission: Admission): Promise<void> {
    // A concurrent stop or cancellation wins even if validation failed before the claim.
    if (!this.accepting || claimed.abort_requested || admission.kind === 'cancelled')
      return this.close(claimed, JobStatus.ABORTED)
    if (admission.kind === 'invalid') {
      console.error('Persisted Job parameters are invalid', claimed.id, admission.error)
      claimed.state = { ...claimed.state, error: admission.error.message }
      return this.close(claimed, JobStatus.FAILED)
    }

    const controller = new AbortController()
    this.active.set(claimed.id, controller)
    const timeout = setTimeout(
      () => controller.abort(JobStatus.TIMED_OUT),
      claimed.timeout_seconds * 1000
    )
    let status: 'finished' | 'failed' = JobStatus.FINISHED
    try {
      await admission.handler.handle(claimed, admission.parameters, controller.signal)
    } catch (error) {
      status = JobStatus.FAILED
      claimed.state = {
        ...claimed.state,
        error: error instanceof Error ? error.message : String(error),
      }
    } finally {
      clearTimeout(timeout)
      this.active.delete(claimed.id)
    }
    await this.close(claimed, finalStatus(controller.signal, status))
  }

  static async checkAbortRequests(): Promise<void> {
    const active = new Map(this.active)
    if (active.size === 0) return
    const result = await Job.dbApi
      .from()
      .select('id')
      .in('id', [...active.keys()])
      .eq('abort_requested', true)
      .throwOnError()
    for (const job of result.data) {
      active.get(job.id)?.abort(JobStatus.ABORTED)
    }
  }

  static async check(): Promise<void> {
    if (!this.accepting) return
    const pending = await Job.getAll({ status: JobStatus.PENDING, limit: 100 })
    for (const job of pending) {
      if (this.active.has(job.id) || !this.handlers.has(job.type)) continue
      void this.run(job.id).catch((error: unknown) => console.error('Job worker failed', error))
    }
  }

  static startWorker(intervalMilliseconds = 30_000): void {
    if (this.worker && this.workerIntervalMilliseconds === intervalMilliseconds) return
    if (this.worker) clearInterval(this.worker)
    this.workerIntervalMilliseconds = intervalMilliseconds
    this.accepting = true
    const scan = () => {
      void this.check().catch((error: unknown) => console.error('Job scan failed', error))
    }
    scan()
    this.worker = setInterval(scan, intervalMilliseconds)
    if (this.abortWatcher !== null) return
    this.abortWatcher = setInterval(() => {
      void this.checkAbortRequests().catch((error: unknown) =>
        console.error('Job abort observation failed', error)
      )
    }, 2000)
  }

  static async stopWorker(): Promise<void> {
    this.accepting = false
    if (this.worker) clearInterval(this.worker)
    if (this.abortWatcher) clearInterval(this.abortWatcher)
    this.worker = null
    this.workerIntervalMilliseconds = null
    this.abortWatcher = null
    for (const controller of this.active.values()) controller.abort(JobStatus.ABORTED)
    await Promise.allSettled(this.admissions.values())
  }
}
