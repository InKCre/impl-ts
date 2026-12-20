import { computed } from 'vue'
import { useAsyncState } from '@vueuse/core'
import { Job } from '@inkcre/core'

export function useSourceJobs(source: number) {
  const {
    state: jobs,
    isLoading: jobsLoading,
    isReady: jobsReady,
    executeImmediate: loadJobs,
  } = useAsyncState(() => Job.getBySource(source, 20, { includeActive: true }), [], {
    onError: () => undefined,
  })
  const lastJob = computed(() => jobs.value[0])
  const runningJob = computed(() => jobs.value.find((job) => !job.isTerminal))
  return { jobs, lastJob, runningJob, jobsLoading, jobsReady, loadJobs }
}
