<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAsyncState, useIntervalFn } from '@vueuse/core'
import { InkLoading, InkButton, InkField, InkSkeleton } from '@inkcre/ui-web'
import LogsViewer from '@/components/obsrv/LogsViewer/LogsViewer.vue'
import { formatTypeId } from '@/utils/format'
import {
  APIError,
  Job,
  JobStatus,
  LEXICAL_INDEX_JOB_TYPES,
  LexicalIndexReportSchema,
  Source,
  telemetryDiagnosticsUrl,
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
const indexOperation = computed(() => {
  if (job.value?.type === LEXICAL_INDEX_JOB_TYPES.maintain) return 'maintain'
  if (job.value?.type === LEXICAL_INDEX_JOB_TYPES.rebuild) return 'rebuild'
  return null
})
const indexContext = computed(() => !!indexOperation.value || route.query.from === 'lexical-index')
const searchQuery = computed(() => ({ q: route.query.q, mode: route.query.mode }))
const indexReport = computed(() => {
  if (!indexOperation.value || job.value?.status !== JobStatus.FINISHED) return null
  const parsed = LexicalIndexReportSchema.safeParse(job.value.state)
  return parsed.success ? parsed.data : null
})
const logsOpen = ref(false)

const formattedState = computed(() => {
  return JSON.stringify(job.value?.state || {}, null, 2)
})
const jobFailureDetails = computed(() => {
  const error = job.value?.state.error
  return typeof error === 'string' ? error : null
})

const statusColor = computed(() => {
  if (!job.value) return ''
  switch (job.value.status) {
    case JobStatus.PENDING:
      return 'status--pending'
    case JobStatus.RUNNING:
      return 'status--running'
    case JobStatus.FINISHED:
      return 'status--finished'
    case JobStatus.FAILED:
      return 'status--failed'
    default:
      return ''
  }
})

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
    logsOpen.value = false
    void refetchJob()
  },
  { immediate: true }
)
</script>

<template>
  <main
    class="job-view"
    :class="{ 'job-view--index': indexContext }"
    :aria-label="`${t('navigation.job')} #${jobId}`"
  >
    <div v-if="indexContext" class="job-view__return">
      <RouterLink :to="{ name: 'LexicalIndex', query: searchQuery }">
        {{ t('infoBase.lexicalIndex.backToMaintenance') }}
      </RouterLink>
    </div>
    <div
      v-if="jobLoading && !job"
      class="job-view__metadata"
      role="status"
      :aria-label="t('common.loading')"
    >
      <InkSkeleton style="width: 45%; height: 1.5rem" />
      <div v-for="index in 6" :key="index" class="job-view__skeleton-row">
        <InkSkeleton style="width: 25%" />
        <InkSkeleton style="width: 65%" />
      </div>
    </div>
    <div v-if="jobError" class="job-view__error" role="alert">
      <span>{{ jobMissing ? t('job.notFound') : t('job.loadFailed') }}</span>
      <details v-if="!jobMissing">
        <summary>{{ t('common.errorDetails') }}</summary>
        <p>{{ jobError instanceof Error ? jobError.message : String(jobError) }}</p>
      </details>
      <InkButton
        :text="t('common.retry')"
        :is-loading="jobLoading"
        :disabled="jobLoading"
        @click="refetchJob()"
      />
      <InkButton :text="t('common.back')" theme="subtle" size="sm" @click="$router.back()" />
    </div>
    <!-- Content -->
    <template v-if="job && !jobMissing">
      <!-- Left Section: Metadata -->
      <section class="job-view__metadata">
        <div class="metadata__header">
          <h1 class="metadata__title">
            <template v-if="indexOperation">{{
              t(`infoBase.lexicalIndex.${indexOperation}`)
            }}</template>
            <template v-else>{{ t('navigation.job') }} #{{ job.id }}</template>
          </h1>
          <span v-if="indexOperation" class="metadata__notice">{{
            t('infoBase.lexicalIndex.job', { id: job.id })
          }}</span>
        </div>

        <p v-if="!indexOperation" class="metadata__notice">{{ t('job.submissionSaved') }}</p>

        <InkField v-if="!indexOperation" :label="t('job.jobId')">
          <span class="metadata__value">{{ job.id }}</span>
        </InkField>

        <a
          v-if="telemetryDiagnosticsUrl && !indexOperation"
          :href="telemetryDiagnosticsUrl"
          target="_blank"
          rel="noopener noreferrer"
          >{{ t('job.openDiagnostics') }}</a
        >

        <InkField :label="t('job.currentStatus')">
          <div class="flex items-center gap-2" :aria-busy="jobLoading">
            <span class="metadata__value" :class="statusColor" role="status">{{
              indexOperation ? t(`infoBase.lexicalIndex.status.${job.status}`) : job.status
            }}</span>
            <InkLoading v-if="jobLoading" variant="spinner" size="xs" aria-hidden="true" />
          </div>
        </InkField>
        <p v-if="indexOperation && job.status === JobStatus.PENDING" class="metadata__notice">
          {{ t('infoBase.lexicalIndex.waiting') }}
        </p>
        <section v-if="indexReport" class="index-report" aria-labelledby="index-report-title">
          <h2 id="index-report-title">{{ t('infoBase.lexicalIndex.batchResult') }}</h2>
          <dl>
            <div>
              <dt>{{ t('infoBase.lexicalIndex.indexed') }}</dt>
              <dd>{{ indexReport.indexed }}</dd>
            </div>
            <div>
              <dt>{{ t('infoBase.lexicalIndex.unavailableCount') }}</dt>
              <dd>{{ indexReport.unavailable }}</dd>
            </div>
            <div>
              <dt>{{ t('infoBase.lexicalIndex.failed') }}</dt>
              <dd>{{ indexReport.failed }}</dd>
            </div>
          </dl>
          <p v-if="indexReport.next_after_block" class="metadata__notice">
            {{ t('infoBase.lexicalIndex.more') }}
          </p>
        </section>
        <RouterLink
          v-if="indexOperation && job.status === JobStatus.FINISHED"
          :to="{ name: 'InfoBaseListOverview', query: searchQuery }"
          class="job-view__search"
          >{{ t('infoBase.lexicalIndex.backToSearch') }}</RouterLink
        >

        <InkField
          v-if="!indexOperation || typeof job.parameters.source === 'number'"
          :label="t('job.source')"
        >
          <InkLoading
            v-if="sourceLoading"
            variant="spinner"
            size="sm"
            :label="t('common.loading')"
          />
          <div v-else-if="sourceError" class="metadata__value" role="alert">
            <span>{{ t('job.sourceLoadFailed') }}</span>
            <InkButton :text="t('common.retry')" size="sm" @click="refetchSource()" />
          </div>
          <div v-else-if="source" class="metadata__value">
            <div class="source-info">
              <span class="source-info__type">{{ formatTypeId(source.type) }}</span>
              <span class="source-info__nickname">{{ source.nickname }}</span>
              <span class="source-info__id">#{{ source.id }}</span>
            </div>
          </div>
          <span v-else class="metadata__value">
            {{ t('job.sourceNotFound') }}
          </span>
        </InkField>

        <InkField :label="t('job.createdAt')">
          <span class="metadata__value">{{ formatDate(job.created_at) }}</span>
        </InkField>

        <InkField :label="t('job.startedAt')">
          <span class="metadata__value">{{ formatDate(job.started_at) }}</span>
        </InkField>

        <InkField :label="t('job.closedAt')">
          <span class="metadata__value">{{ formatDate(job.closed_at) }}</span>
        </InkField>

        <InkField v-if="jobFailureDetails !== null" :label="t('common.errorDetails')">
          <pre class="metadata__value" :aria-label="t('common.errorDetails')">{{
            jobFailureDetails
          }}</pre>
        </InkField>

        <details v-if="indexOperation" class="job-view__raw">
          <summary>{{ t('job.state') }}</summary>
          <pre class="metadata__value" :aria-label="t('job.state')">{{ formattedState }}</pre>
        </details>
        <InkField v-else :label="t('job.state')">
          <pre class="metadata__value" :aria-label="t('job.state')">{{ formattedState }}</pre>
        </InkField>
      </section>

      <!-- Right Section: Logs -->
      <component
        :is="indexOperation ? 'details' : 'section'"
        class="job-view__logs"
        @toggle="logsOpen = ($event.currentTarget as HTMLDetailsElement).open"
      >
        <summary v-if="indexOperation">{{ t('observability.records') }}</summary>
        <h2 v-else class="job-view__logs__title">{{ t('observability.records') }}</h2>
        <a
          v-if="indexOperation && telemetryDiagnosticsUrl"
          :href="telemetryDiagnosticsUrl"
          target="_blank"
          rel="noopener noreferrer"
        >
          {{ t('job.openDiagnostics') }}
        </a>
        <LogsViewer
          v-if="!indexOperation || logsOpen"
          class="flex-1 w-full"
          :job-id="job.id"
          :created-at="job.created_at.toISOString()"
          :closed-at="job.closed_at?.toISOString()"
          :enable-polling="enableLogsPolling"
          :polling-interval="pollingInterval"
        />
      </component>
    </template>
  </main>
</template>

<style lang="scss" scoped src="./job.scss" />
