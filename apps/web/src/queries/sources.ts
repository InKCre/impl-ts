import { queryOptions, skipToken, useMutation, useQueryClient } from '@tanstack/vue-query'
import {
  Cron,
  Job,
  JobManager,
  JobStatus,
  Source,
  SOURCE_BACKFILL_JOB_TYPE,
  SOURCE_COLLECT_JOB_TYPE,
} from '@inkcre/core'

export const runningInterval = 1500

export const jobQuery = (id: number) =>
  queryOptions({
    queryKey: ['job', id],
    queryFn: () => Job.get(id),
    refetchInterval: ({ state: { data, error } }) => {
      if (!data || error || data.isTerminal) return false
      return data.status === JobStatus.RUNNING ? runningInterval : 5000
    },
    refetchIntervalInBackground: true,
  })

export const sourceQuery = (id?: number) =>
  queryOptions({
    queryKey: ['source', id],
    queryFn: id === undefined ? skipToken : () => Source.get(id),
  })

export const sourceLists = ['sources'] as const
export const sourcesQuery = queryOptions({
  queryKey: [...sourceLists, 'list'],
  queryFn: () => Source.getAll(),
})

// A manual refresh of the list also refreshes the activity of its mounted cards.
export const sourceJobs = (source: number) =>
  queryOptions({
    queryKey: [...sourceLists, 'jobs', source],
    queryFn: () => Job.getBySource(source, 20, { includeActive: true }),
    select: (jobs) => ({ jobs, lastJob: jobs[0], runningJob: jobs.find((job) => !job.isTerminal) }),
  })

export const sourceCrons = (source: number) =>
  queryOptions({
    queryKey: ['crons', source],
    queryFn: () => Cron.getBySource(source),
  })

export type Collection = { intent: 'ordinary' | 'backfill'; config: string }

export function useJobSubmission<T>(source: number, mutationFn: (input: T) => Promise<Job>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    // A lost response can still mean a commit. Discard even an unfinished first read.
    onSettled: () => {
      void client.resetQueries(sourceJobs(source))
    },
  })
}

export function useStartCollection(source: number) {
  return useJobSubmission(source, ({ intent, config }: Collection) =>
    JobManager.create(intent === 'ordinary' ? SOURCE_COLLECT_JOB_TYPE : SOURCE_BACKFILL_JOB_TYPE, {
      source,
      config: JSON.parse(config),
    })
  )
}
