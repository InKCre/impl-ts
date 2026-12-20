<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useAsyncState, useIntervalFn } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { InkButton, InkDropdown, InkForm, InkInput, InkLoading } from '@inkcre/ui-web'
import {
  configStore,
  createObservabilityClient,
  OBSERVATION_MAX_WINDOW_MS,
  type ObservationQuery,
  type ObservationRecord,
} from '@inkcre/core'
import { defaultObservationWindow, type ObservationExplorerProps } from './ObservationExplorer'

const props = withDefaults(defineProps<ObservationExplorerProps>(), {
  embedded: false,
  enablePolling: false,
  pollingInterval: 5000,
})
const { t, locale } = useI18n()
const hours = ref(1)
const severity = ref(0)
const kind = ref<ObservationRecord['kind'] | ''>('')
const filters = reactive({
  text: '',
  job: '',
  peer: '',
  trace: '',
  operation: '',
  since: '',
  until: '',
})
const chronological = ref(false)
const validationError = ref('')
const expanded = ref<string | null>(null)
const client = computed(createObservabilityClient)
let applied: Omit<ObservationQuery, 'since' | 'until'> = { limit: 200 }
let range: number | ReturnType<typeof defaultObservationWindow> = 1
const readOptions = { immediate: false, resetOnExecute: false, onError: () => undefined }
const {
  state: page,
  error,
  isLoading: querying,
  executeImmediate: readPage,
} = useAsyncState(
  async () => {
    const { since, until, limited } =
      typeof range === 'number'
        ? defaultObservationWindow(Date.now(), range, props.jobCreatedAt, props.jobClosedAt)
        : range
    return { ...(await client.value.query({ ...applied, since, until })), limited }
  },
  null,
  readOptions
)
const {
  state: status,
  error: statusError,
  isLoading: readingStatus,
  executeImmediate: readStatus,
} = useAsyncState(async () => client.value.status(), null, readOptions)
const loading = computed(() => querying.value || readingStatus.value)

const records = computed(() => {
  const entries = page.value?.records ?? []
  return chronological.value ? [...entries].reverse() : entries
})
const errorCount = computed(
  () => records.value.filter((record) => record.severity_number >= 17).length
)
const durations = computed(() =>
  records.value.flatMap((record) => {
    if (record.kind !== 'span') return []
    const duration = record.attributes.duration_ms
    return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
      ? [duration]
      : []
  })
)
const meanDuration = computed(() =>
  durations.value.length
    ? Math.round(durations.value.reduce((sum, value) => sum + value, 0) / durations.value.length)
    : null
)
const partialJobWindow = computed(() => {
  if (!page.value || !props.jobCreatedAt) return false
  const created = Date.parse(props.jobCreatedAt)
  const end = props.jobClosedAt ? Date.parse(props.jobClosedAt) : Date.now()
  return (
    Math.min(created, end) < Date.parse(page.value.since) ||
    Math.max(created, end) >= Date.parse(page.value.until)
  )
})
const windowOptions = computed(() => [
  { value: 1, label: t('observability.lastHour') },
  { value: 24, label: t('observability.lastDay') },
  { value: 168, label: t('observability.lastWeek') },
])
const severityOptions = computed(() => [
  { value: 0, label: t('observability.allLevels') },
  { value: 9, label: t('observability.infoAbove') },
  { value: 13, label: t('observability.warnAbove') },
  { value: 17, label: t('observability.errorAbove') },
])
const kindOptions = computed(() => [
  { value: '', label: t('observability.allKinds') },
  { value: 'log', label: t('observability.log') },
  { value: 'event', label: t('observability.event') },
  { value: 'span', label: t('observability.span') },
])

function dateLabel(value: string): string {
  return new Date(value).toLocaleString(locale.value, { hour12: false })
}

function relatedJob(record: ObservationRecord): number | null {
  const value = record.attributes['inkcre.job.id']
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value
  const legacy = record.trace_id?.match(/^job\.(\d+)$/)
  return legacy ? Number(legacy[1]) : null
}

function refresh() {
  void readPage()
  void readStatus()
}

function apply(): void {
  const jobId = props.jobId ?? (filters.job.trim() ? Number(filters.job) : undefined)
  if (jobId !== undefined && (!Number.isSafeInteger(jobId) || jobId < 1)) {
    validationError.value = t('observability.invalidJob')
    return
  }
  if (filters.since || filters.until) {
    const start = Date.parse(filters.since)
    const end = Date.parse(filters.until)
    const duration = end - start
    if (!(duration > 0 && duration <= OBSERVATION_MAX_WINDOW_MS)) {
      validationError.value = t('observability.invalidWindow')
      return
    }
    range = {
      since: new Date(start).toISOString(),
      until: new Date(end).toISOString(),
      limited: false,
    }
  } else range = Number(hours.value)
  validationError.value = ''
  applied = {
    limit: 200,
    job_id: jobId,
    trace_id: props.traceId || filters.trace.trim() || undefined,
    peer_id: filters.peer.trim() || undefined,
    operation: filters.operation.trim() || undefined,
    text: filters.text.trim() || undefined,
    severity_min: Number(severity.value) || undefined,
    kind: kind.value || undefined,
  }
  page.value = null
  expanded.value = null
  refresh()
}

function correlate(field: 'peer' | 'trace' | 'operation', value: unknown) {
  filters[field] = String(value)
  apply()
}

function correlations(record: ObservationRecord) {
  return (
    [
      { field: 'trace', label: 'sameTrace', value: record.trace_id },
      { field: 'peer', label: 'samePeer', value: record.attributes['inkcre.peer.id'] },
      { field: 'operation', label: 'sameOperation', value: record.attributes['inkcre.operation'] },
    ] as const
  ).filter((item) => item.value)
}

const { pause, resume } = useIntervalFn(
  () => {
    if (!loading.value && !error.value && !validationError.value) refresh()
  },
  () => props.pollingInterval,
  { immediate: false }
)
watch(() => props.jobClosedAt, refresh)
watch(
  () => props.enablePolling,
  (enabled) => (enabled ? resume() : pause()),
  { immediate: true }
)
watch(
  () => [
    configStore.metaConfig.INKCRE_PGREST_URL,
    configStore.metaConfig.INKCRE_JWT_SECRET,
    configStore.metaConfig.INKCRE_PEER_ID,
    props.jobId,
    props.traceId,
    props.jobCreatedAt,
  ],
  () => {
    filters.since = ''
    filters.until = ''
    page.value = null
    expanded.value = null
    status.value = null
    apply()
  },
  { immediate: true }
)
</script>

<template>
  <section
    class="observation-explorer"
    :class="{ 'observation-explorer--embedded': embedded }"
    :aria-label="t('observability.title')"
  >
    <header v-if="!embedded" class="observation-explorer__header">
      <h1>{{ t('observability.title') }}</h1>
      <p>{{ t('observability.intro') }}</p>
    </header>

    <details class="observation-explorer__backend" :open="!embedded">
      <summary>
        {{ t('observability.backendStatus')
        }}<template v-if="status"> · {{ status.backend }}</template>
      </summary>
      <template v-if="status">
        <dl class="observation-explorer__status">
          <div>
            <dt>{{ t('observability.configuration') }}</dt>
            <dd>
              {{ t(status.configured ? 'observability.available' : 'observability.unavailable') }}
            </dd>
          </div>
          <div>
            <dt>{{ t('observability.recording') }}</dt>
            <dd>{{ t(status.recording ? 'observability.enabled' : 'observability.disabled') }}</dd>
          </div>
          <div>
            <dt>{{ t('observability.query') }}</dt>
            <dd>
              {{ t(status.queryable ? 'observability.available' : 'observability.unavailable') }}
            </dd>
          </div>
          <div>
            <dt>{{ t('observability.dropped') }}</dt>
            <dd>{{ status.dropped ?? t('observability.notObserved') }}</dd>
          </div>
        </dl>
        <p v-if="status.history">{{ status.history }}</p>
        <p v-if="status.error" class="observation-explorer__warning">{{ status.error }}</p>
      </template>
      <p v-if="statusError" role="status">{{ t('observability.statusFailed') }}</p>
      <p>{{ t('observability.scopeNote') }}</p>
    </details>

    <InkForm layout="col" @submit="apply">
      <div class="observation-explorer__filters">
        <InkDropdown
          v-if="!jobCreatedAt"
          v-model="hours"
          :label="t('observability.window')"
          :options="windowOptions"
        />
        <InkDropdown
          v-model="severity"
          :label="t('observability.severity')"
          :options="severityOptions"
        />
        <InkDropdown v-model="kind" :label="t('observability.kind')" :options="kindOptions" />
        <InkInput v-model="filters.text" :label="t('observability.search')" />
      </div>
      <details class="observation-explorer__correlation">
        <summary>{{ t(embedded ? 'observability.timeRange' : 'observability.correlate') }}</summary>
        <div v-if="!embedded" class="observation-explorer__filters">
          <InkInput
            v-model="filters.job"
            :label="t('observability.jobId')"
            native-type="number"
            :error="validationError"
          />
          <InkInput v-model="filters.peer" :label="t('observability.peerId')" />
          <InkInput v-model="filters.trace" :label="t('observability.traceId')" />
          <InkInput v-model="filters.operation" :label="t('observability.operation')" />
        </div>
        <p class="observation-explorer__hint">{{ t('observability.absoluteWindow') }}</p>
        <p v-if="jobCreatedAt" class="observation-explorer__hint">
          {{ t('observability.jobWindow') }}
        </p>
        <div class="observation-explorer__filters">
          <InkInput
            v-model="filters.since"
            native-type="datetime-local"
            :label="t('observability.since')"
          />
          <InkInput
            v-model="filters.until"
            native-type="datetime-local"
            :label="t('observability.until')"
          />
        </div>
      </details>
      <p v-if="validationError" class="observation-explorer__warning" role="alert">
        {{ validationError }}
      </p>
      <div class="observation-explorer__actions">
        <InkButton native-type="submit" theme="primary" :text="t('observability.apply')" />
        <InkButton
          :text="t('common.refresh')"
          :is-loading="loading"
          @click="!loading && refresh()"
        />
        <InkButton
          :text="t(chronological ? 'observability.newestFirst' : 'observability.timeline')"
          :aria-pressed="chronological"
          @click="chronological = !chronological"
        />
      </div>
    </InkForm>

    <div v-if="page" class="observation-explorer__summary">
      <p>
        {{
          t('observability.windowShown', {
            since: dateLabel(page.since),
            until: dateLabel(page.until),
          })
        }}
        · {{ page.backend }}
      </p>
      <dl class="observation-explorer__status">
        <div>
          <dt>{{ t('observability.returned') }}</dt>
          <dd>{{ records.length }}</dd>
        </div>
        <div>
          <dt>{{ t('observability.errors') }}</dt>
          <dd>{{ errorCount }}</dd>
        </div>
        <div>
          <dt>{{ t('observability.meanDuration') }}</dt>
          <dd>
            {{ meanDuration === null ? t('observability.notObserved') : `${meanDuration} ms` }}
          </dd>
        </div>
      </dl>
      <p>{{ t('observability.sampleNote') }}</p>
      <p v-if="page.limited" class="observation-explorer__warning" role="status">
        {{ t('observability.windowLimited') }}
      </p>
      <p v-else-if="partialJobWindow" class="observation-explorer__warning" role="status">
        {{ t('observability.partialJobWindow') }}
      </p>
      <p v-if="page.truncated" class="observation-explorer__warning" role="status">
        {{ t('observability.truncated') }}
      </p>
    </div>

    <div v-if="error" class="observation-explorer__error" role="alert">
      <p>{{ t('observability.loadFailed') }}</p>
      <p v-if="page">{{ t('observability.keptResults') }}</p>
      <InkButton :text="t('common.retry')" @click="!loading && refresh()" />
    </div>
    <InkLoading v-if="loading" variant="spinner" size="sm" :label="t('logs.loading')" />
    <p v-else-if="enablePolling && !error" class="observation-explorer__hint">
      {{ t('logs.autoUpdating') }}
    </p>
    <div
      v-if="page && !loading && !error && records.length === 0"
      class="observation-explorer__empty"
      role="status"
    >
      <p>{{ t('observability.empty') }}</p>
      <p>{{ t('observability.emptyExplanation') }}</p>
    </div>

    <ol
      class="observation-explorer__records"
      :aria-label="t(chronological ? 'observability.timeline' : 'observability.records')"
    >
      <li
        v-for="record in records"
        :key="record.id"
        class="observation-explorer__record"
        :class="{ 'observation-explorer__record--error': record.severity_number >= 17 }"
      >
        <button
          class="observation-explorer__record-heading"
          type="button"
          :aria-expanded="expanded === record.id"
          @click="expanded = expanded === record.id ? null : record.id"
        >
          <time :datetime="record.timestamp">{{ dateLabel(record.timestamp) }}</time>
          <span class="observation-explorer__level">{{ record.severity_text }}</span>
          <span
            >{{ record.event_name || record.body
            }}<small v-if="typeof record.attributes.duration_ms === 'number'">
              · {{ record.attributes.duration_ms }} ms</small
            ></span
          >
          <span class="observation-explorer__hint">{{ t(`observability.${record.kind}`) }}</span>
        </button>
        <div v-if="expanded === record.id" class="observation-explorer__detail">
          <p class="observation-explorer__body">{{ record.body }}</p>
          <dl>
            <dt>{{ t('observability.traceId') }}</dt>
            <dd>{{ record.trace_id || t('observability.notObserved') }}</dd>
            <dt>{{ t('observability.spanId') }}</dt>
            <dd>{{ record.span_id || t('observability.notObserved') }}</dd>
          </dl>
          <div class="observation-explorer__actions">
            <router-link
              v-if="relatedJob(record) !== null"
              :to="{ name: 'Job', params: { id: relatedJob(record)! } }"
              >{{ t('observability.openJob', { id: relatedJob(record) }) }}</router-link
            >
            <template v-if="!embedded">
              <InkButton
                v-for="{ field, label, value } in correlations(record)"
                :key="field"
                size="sm"
                :text="t(`observability.${label}`)"
                @click="correlate(field, value)"
              />
            </template>
          </div>
          <details>
            <summary>{{ t('observability.attributes') }}</summary>
            <pre>{{ JSON.stringify(record.attributes, null, 2) }}</pre>
          </details>
        </div>
      </li>
    </ol>
  </section>
</template>

<style lang="scss" scoped src="./ObservationExplorer.scss" />
