<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAsyncState, useIntervalFn } from '@vueuse/core'
import { InkSkeleton } from '@inkcre/ui-web'
import JobStatusBadge from '../JobStatusBadge.vue'
import LogsViewer from '@/components/obsrv/LogsViewer/LogsViewer.vue'
import { formatTypeId } from '@/utils/format'
import {
  APIError,
  Job,
  JobStatus,
  Source,
  telemetryDiagnosticsUrl,
  LEXICAL_INDEX_JOB_TYPES,
  LexicalIndexReportSchema,
} from '@inkcre/core'
import dayjs from 'dayjs'

const route = useRoute()
const { t } = useI18n()

// --- data ---
const jobId = computed(() => Number(route.params.id))
const pollingInterval = computed(() => (isRunning.value ? 1500 : 5000))

const {
  state: job,
  isLoading: jobLoading,
  error: jobError,
  executeImmediate: refetchJob,
} = useAsyncState(() => Job.get(jobId.value), null, {
  immediate: false,
  resetOnExecute: false,
  onError: () => {},
})
const jobMissing = computed(
  () => jobError.value instanceof APIError && jobError.value.status === 404
)

const {
  state: source,
  executeImmediate: refetchSource,
  isLoading: sourceLoading,
  error: sourceError,
} = useAsyncState(
  async () => {
    const sourceRef = job.value?.parameters.source
    if (typeof sourceRef === 'number') {
      return await Source.get(sourceRef)
    }
    return null
  },
  null,
  { immediate: false, onError: () => {} }
)

// --- logs ---
const enableLogsPolling = computed(() => isRunning.value)

// --- computed ---
const isRunning = computed(() => job.value?.status === JobStatus.RUNNING)

const formattedState = computed(() => {
  return JSON.stringify(job.value?.state || {}, null, 2)
})
const jobFailureDetails = computed(() => {
  const error = job.value?.state.error
  return typeof error === 'string' ? error : null
})

const operation = computed(() => {
  if (job.value?.type === LEXICAL_INDEX_JOB_TYPES.maintain) return 'maintain'
  if (job.value?.type === LEXICAL_INDEX_JOB_TYPES.rebuild) return 'rebuild'
  return null
})
const report = computed(() => {
  if (!operation.value || job.value?.status !== JobStatus.FINISHED) return null
  const parsed = LexicalIndexReportSchema.safeParse(job.value.state)
  return parsed.success ? parsed.data : null
})
const showLogs = ref(false)
const indexContext = computed(() => route.query.from === 'lexical-index' || !!operation.value)
const searchQuery = computed(() => ({ q: route.query.q, mode: route.query.mode }))

function updateLogsVisibility(event: Event) {
  showLogs.value = (event.currentTarget as HTMLDetailsElement).open
}

// --- methods ---
const formatDate = (date: Date | null) => {
  if (!date) return t('job.notAvailable')
  return dayjs(date).format('YYYY-MM-DD HH:mm:ss')
}

// --- watchers ---
watch(
  () => job.value?.parameters.source,
  () => void refetchSource(),
  { immediate: true }
)

const { pause: pausePolling, resume: resumePolling } = useIntervalFn(
  () => {
    if (!jobLoading.value) void refetchJob()
  },
  pollingInterval,
  { immediate: false }
)

watch([job, jobError], () => {
  if (job.value && !job.value.isTerminal && !jobError.value) resumePolling()
  else pausePolling()
})

watch(
  jobId,
  () => {
    job.value = null
    showLogs.value = false
    void refetchJob()
  },
  { immediate: true }
)
</script>

<template>
  <main class="task-flow job-view" :aria-label="`${t('navigation.job')} #${jobId}`">
    <div class="task-flow__container">
      <RouterLink
        v-if="indexContext"
        class="flow-link task-flow__back"
        :to="{ name: 'LexicalIndex', query: searchQuery }"
      >
        <span class="i-mdi-arrow-left" aria-hidden="true" />
        {{ t('infoBase.lexicalIndex.title') }}
      </RouterLink>

      <div
        v-if="jobLoading && !job"
        class="flow-message"
        role="status"
        :aria-label="t('common.loading')"
      >
        <InkSkeleton style="width: 42%; height: 1.5rem" />
      </div>
      <div v-if="jobError" class="flow-message flow-message--error" role="alert">
        <h2>{{ jobMissing ? t('job.notFound') : t('job.loadFailed') }}</h2>
        <details v-if="!jobMissing">
          <summary>{{ t('common.errorDetails') }}</summary>
          <p>{{ jobError instanceof Error ? jobError.message : String(jobError) }}</p>
        </details>
        <div class="job-view__actions">
          <button class="flow-button" type="button" :disabled="jobLoading" @click="refetchJob()">
            {{ t('common.retry') }}
          </button>
          <button v-if="!indexContext" class="flow-button" type="button" @click="$router.back()">
            {{ t('common.back') }}
          </button>
        </div>
      </div>

      <template v-if="job && !jobMissing">
        <header class="job-hero">
          <div>
            <p v-if="operation" class="job-hero__id">
              {{ t('infoBase.lexicalIndex.job', { id: job.id }) }}
            </p>
            <h1 class="task-flow__title">
              {{
                operation
                  ? t(`infoBase.lexicalIndex.${operation}`)
                  : `${t('navigation.job')} #${job.id}`
              }}
            </h1>
          </div>
          <JobStatusBadge :status="job.status" />
        </header>

        <p v-if="operation && job.status === JobStatus.PENDING" class="task-flow__lead">
          {{ t('infoBase.lexicalIndex.waiting') }}
        </p>
        <p v-else-if="operation && isRunning" class="task-flow__lead">
          {{ t('job.indexRunning') }}
        </p>

        <section v-if="report" class="task-flow__box job-report" aria-labelledby="job-report-title">
          <div class="job-report__header">
            <h2 id="job-report-title">{{ t('job.batchResult') }}</h2>
            <RouterLink
              class="flow-link"
              :to="{ name: 'InfoBaseListOverview', query: searchQuery }"
            >
              {{ t('infoBase.lexicalIndex.backToSearch') }}
              <span class="i-mdi-arrow-right" aria-hidden="true" />
            </RouterLink>
          </div>
          <dl class="job-report__counts">
            <div>
              <dt>{{ t('job.indexedCount') }}</dt>
              <dd>{{ report.indexed }}</dd>
            </div>
            <div>
              <dt>{{ t('job.unavailableCount') }}</dt>
              <dd>{{ report.unavailable }}</dd>
            </div>
            <div>
              <dt>{{ t('job.failedCount') }}</dt>
              <dd>{{ report.failed }}</dd>
            </div>
          </dl>
          <p v-if="report.next_after_block">{{ t('infoBase.lexicalIndex.more') }}</p>
        </section>

        <section class="task-flow__box job-facts" aria-labelledby="job-facts-title">
          <h2 id="job-facts-title">{{ t('job.execution') }}</h2>
          <dl class="job-facts__timeline">
            <div>
              <dt>{{ t('job.createdAt') }}</dt>
              <dd>{{ formatDate(job.created_at) }}</dd>
            </div>
            <div>
              <dt>{{ t('job.startedAt') }}</dt>
              <dd>{{ formatDate(job.started_at) }}</dd>
            </div>
            <div>
              <dt>{{ t('job.closedAt') }}</dt>
              <dd>{{ formatDate(job.closed_at) }}</dd>
            </div>
          </dl>
          <div v-if="typeof job.parameters.source === 'number'" class="job-facts__source">
            <h3>{{ t('job.source') }}</h3>
            <InkSkeleton v-if="sourceLoading" style="width: 35%" />
            <div v-else-if="sourceError" role="alert">
              <p>{{ t('job.sourceLoadFailed') }}</p>
              <button class="flow-button" type="button" @click="refetchSource()">
                {{ t('common.retry') }}
              </button>
            </div>
            <RouterLink
              v-else-if="source"
              class="flow-link"
              :to="{ name: 'Source', params: { id: source.id } }"
            >
              {{ source.nickname || formatTypeId(source.type) }} · #{{ source.id }}
            </RouterLink>
            <p v-else>{{ t('job.sourceNotFound') }}</p>
          </div>
        </section>

        <section v-if="jobFailureDetails !== null" class="flow-message flow-message--error">
          <h2>{{ t('common.errorDetails') }}</h2>
          <pre class="job-view__raw" :aria-label="t('common.errorDetails')">{{
            jobFailureDetails
          }}</pre>
        </section>

        <details class="task-flow__box job-disclosure" :open="!operation">
          <summary>{{ t('job.state') }}</summary>
          <pre class="job-view__raw" :aria-label="t('job.state')">{{ formattedState }}</pre>
        </details>

        <details
          class="task-flow__box job-disclosure"
          :open="!operation"
          @toggle="updateLogsVisibility"
        >
          <summary>{{ t('observability.records') }}</summary>
          <a
            v-if="telemetryDiagnosticsUrl"
            class="flow-link"
            :href="telemetryDiagnosticsUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ t('job.openDiagnostics') }}
          </a>
          <LogsViewer
            v-if="!operation || showLogs"
            :job-id="job.id"
            :created-at="job.created_at.toISOString()"
            :closed-at="job.closed_at?.toISOString()"
            :enable-polling="enableLogsPolling"
            :polling-interval="pollingInterval"
          />
        </details>
      </template>
    </div>
  </main>
</template>

<style lang="scss" scoped src="./job.scss" />
