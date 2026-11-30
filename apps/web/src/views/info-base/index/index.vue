<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useIntervalFn } from '@vueuse/core'
import { useRoute } from 'vue-router'
import { InkSkeleton } from '@inkcre/ui-web'
import JobStatusBadge from '@/views/jobs/JobStatusBadge.vue'
import {
  configStore,
  Job,
  JobManager,
  JobStatus,
  JobType,
  LEXICAL_INDEX_JOB_TYPES,
  LexicalIndexReportSchema,
} from '@inkcre/core'

const { t, d } = useI18n()
const operations = ['maintain', 'rebuild'] as const
type Operation = (typeof operations)[number]
type JobSummary = { latest: Job | undefined; active: Job | undefined }

const route = useRoute()
const heading = ref<HTMLElement | null>(null)
const rebuildDialog = ref<HTMLDialogElement | null>(null)
const searchQuery = computed(() => ({ q: route.query.q, mode: route.query.mode }))
const loading = ref(false)
const submitting = ref<Operation | null>(null)
const readError = ref(false)
const submitError = ref<Operation | null>(null)
const registered = shallowRef<ReadonlySet<string>>()
const summaries = shallowRef<Partial<Record<Operation, JobSummary>>>({})
let connectionGeneration = 0

const meta = computed(() => configStore.metaConfig)
const activeStatuses = [JobStatus.PENDING, JobStatus.RUNNING]

async function refresh(checkTypes = false) {
  if (loading.value || submitting.value) return
  loading.value = true
  readError.value = false
  const generation = connectionGeneration
  try {
    const [types, ...entries] = await Promise.all([
      checkTypes || !registered.value ? JobType.getAll() : undefined,
      ...operations.map(async (operation) => {
        const type = LEXICAL_INDEX_JOB_TYPES[operation]
        const [[latest], [active]] = await Promise.all([
          Job.getAll({ type, limit: 1 }),
          Job.getAll({ type, status: activeStatuses, limit: 1 }),
        ])
        return [operation, { latest, active }] as const
      }),
    ])
    if (generation !== connectionGeneration) return
    if (types) registered.value = new Set(types.map(({ id }) => id))
    summaries.value = Object.fromEntries(entries)
    if (checkTypes) submitError.value = null
  } catch {
    if (generation === connectionGeneration) readError.value = true
  } finally {
    if (generation === connectionGeneration) loading.value = false
  }
}

const rows = computed(() =>
  operations.map((operation) => {
    const summary = summaries.value[operation]
    const job = summary?.latest
    const active = summary?.active ?? (job && !job.isTerminal ? job : undefined)
    const parsed = LexicalIndexReportSchema.safeParse(job?.state)
    const report = job?.status === JobStatus.FINISHED && parsed.success ? parsed.data : null
    const canContinue =
      !!report?.next_after_block && (operation === 'maintain' || !!report.rebuild_cutoff)
    const actionsDisabled =
      loading.value ||
      readError.value ||
      !!active ||
      submitting.value !== null ||
      submitError.value === operation
    return { operation, job, active, report, canContinue, actionsDisabled }
  })
)

const activity = computed(() =>
  rows.value
    .flatMap(({ operation, job, active, report, canContinue, actionsDisabled }) => {
      const items = job ? [{ operation, job, report, canContinue, actionsDisabled }] : []
      if (active && active.id !== job?.id) {
        items.push({ operation, job: active, report: null, canContinue: false, actionsDisabled })
      }
      return items
    })
    .sort((a, b) => b.job.id - a.job.id)
)

function confirmRebuild() {
  rebuildDialog.value?.close()
  void submit('rebuild', false)
}

async function submit(operation: Operation, resume: boolean) {
  const type = LEXICAL_INDEX_JOB_TYPES[operation]
  const row = rows.value.find((entry) => entry.operation === operation)
  if (!row || row.actionsDisabled || !registered.value?.has(type)) return
  const report = row.report
  if (resume && !row.canContinue) return
  const parameters =
    resume && report
      ? { options: { after_block: report.next_after_block, rebuild_cutoff: report.rebuild_cutoff } }
      : {}
  const generation = connectionGeneration
  submitting.value = operation
  submitError.value = null
  try {
    const job = await JobManager.create(type, parameters)
    if (generation !== connectionGeneration) return
    summaries.value = { ...summaries.value, [operation]: { latest: job, active: job } }
  } catch {
    if (generation === connectionGeneration) submitError.value = operation
  } finally {
    if (generation === connectionGeneration) submitting.value = null
  }
}

watch(
  () => [meta.value.INKCRE_PGREST_URL, meta.value.INKCRE_JWT_SECRET, meta.value.INKCRE_PEER_ID],
  () => {
    connectionGeneration++
    summaries.value = {}
    registered.value = undefined
    loading.value = false
    submitting.value = null
    submitError.value = null
    void refresh()
  },
  { flush: 'sync' }
)
onMounted(() => {
  heading.value?.focus({ preventScroll: true })
  void refresh(true)
})
onBeforeUnmount(() => connectionGeneration++)

const { pause, resume } = useIntervalFn(() => void refresh(), 5000, { immediate: false })
watch(
  () => !readError.value && rows.value.some(({ active }) => active),
  (poll) => (poll ? resume() : pause())
)
</script>

<template>
  <main class="task-flow index-view">
    <div class="task-flow__container">
      <RouterLink
        class="flow-link task-flow__back"
        :to="{ name: 'InfoBaseListOverview', query: searchQuery }"
      >
        <span class="i-mdi-arrow-left" aria-hidden="true" />
        {{ t('infoBase.lexicalIndex.backToSearch') }}
      </RouterLink>
      <header>
        <h1 ref="heading" class="task-flow__title" tabindex="-1">
          {{ t('infoBase.lexicalIndex.title') }}
        </h1>
        <p class="task-flow__lead">{{ t('infoBase.lexicalIndex.description') }}</p>
      </header>

      <section class="index-actions" :aria-label="t('infoBase.lexicalIndex.actions')">
        <div
          v-for="{ operation, active, actionsDisabled } in rows"
          :key="operation"
          class="task-flow__box index-action"
        >
          <div class="index-action__icon" aria-hidden="true">
            <span v-if="operation === 'maintain'" class="i-mdi-database-sync-outline" />
            <span v-else class="i-mdi-database-refresh-outline" />
          </div>
          <div>
            <h2>{{ t(`infoBase.lexicalIndex.${operation}`) }}</h2>
            <p>{{ t(`infoBase.lexicalIndex.${operation}Description`) }}</p>
            <p
              v-if="registered && !registered.has(LEXICAL_INDEX_JOB_TYPES[operation])"
              class="index-action__note"
            >
              {{ t('infoBase.lexicalIndex.unavailable') }}
            </p>
            <p v-if="submitError === operation" class="index-action__error" role="alert">
              {{ t('infoBase.lexicalIndex.submitError') }}
            </p>
          </div>
          <div
            v-if="registered?.has(LEXICAL_INDEX_JOB_TYPES[operation])"
            class="index-action__controls"
          >
            <button
              type="button"
              class="flow-button"
              :class="{ 'flow-button--primary': operation === 'maintain' }"
              :aria-busy="submitting === operation"
              :disabled="actionsDisabled"
              @click="
                operation === 'maintain' ? submit('maintain', false) : rebuildDialog?.showModal()
              "
            >
              {{
                submitting === operation
                  ? t('infoBase.lexicalIndex.submitting')
                  : t(`infoBase.lexicalIndex.${operation}Action`)
              }}
            </button>
            <span v-if="active" class="index-action__note">{{
              t('infoBase.lexicalIndex.jobActive')
            }}</span>
          </div>
        </div>
      </section>

      <section class="index-activity" aria-labelledby="index-activity-title">
        <header class="index-activity__header">
          <h2 id="index-activity-title">{{ t('infoBase.lexicalIndex.activity') }}</h2>
          <button
            class="flow-button"
            type="button"
            :disabled="loading || submitting !== null"
            @click="refresh(true)"
          >
            <span class="i-mdi-refresh" aria-hidden="true" />
            {{ t('common.refresh') }}
          </button>
        </header>
        <div v-if="readError" class="flow-message flow-message--error" role="alert">
          {{ t('infoBase.lexicalIndex.readError') }}
        </div>
        <div
          v-if="!registered && loading && !activity.length"
          class="flow-message"
          role="status"
          :aria-label="t('common.loading')"
        >
          <InkSkeleton style="width: 38%" />
        </div>
        <div v-else-if="registered && !activity.length && !readError" class="flow-message">
          <h2>{{ t('infoBase.lexicalIndex.noJobs') }}</h2>
          <p>{{ t('infoBase.lexicalIndex.noJobsHint') }}</p>
        </div>
        <ol
          v-else-if="activity.length"
          class="task-flow__box index-activity__list"
          aria-live="polite"
        >
          <li v-for="item in activity" :key="item.job.id" class="index-run">
            <div class="index-run__identity">
              <strong>{{ t(`infoBase.lexicalIndex.${item.operation}`) }}</strong>
              <span>
                {{ t('infoBase.lexicalIndex.job', { id: item.job.id }) }} ·
                {{
                  d(item.job.closed_at ?? item.job.created_at, {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })
                }}
              </span>
            </div>
            <div class="index-run__status">
              <JobStatusBadge :status="item.job.status" />
              <p v-if="item.job.status === JobStatus.PENDING">
                {{ t('infoBase.lexicalIndex.waiting') }}
              </p>
              <p v-if="item.report">{{ t('infoBase.lexicalIndex.counts', item.report) }}</p>
              <p v-if="item.canContinue">{{ t('infoBase.lexicalIndex.more') }}</p>
            </div>
            <div class="index-run__actions">
              <button
                v-if="item.canContinue"
                class="flow-button"
                type="button"
                :disabled="item.actionsDisabled"
                @click="submit(item.operation, true)"
              >
                {{ t('infoBase.lexicalIndex.continue') }}
              </button>
              <RouterLink
                class="flow-link"
                :to="{
                  name: 'Job',
                  params: { id: item.job.id },
                  query: { ...searchQuery, from: 'lexical-index' },
                }"
              >
                {{ t('infoBase.lexicalIndex.viewJob', { id: item.job.id }) }}
                <span class="i-mdi-arrow-right" aria-hidden="true" />
              </RouterLink>
            </div>
          </li>
        </ol>
      </section>
    </div>

    <dialog ref="rebuildDialog" class="index-dialog" aria-labelledby="index-dialog-title">
      <span class="index-dialog__icon i-mdi-database-refresh-outline" aria-hidden="true" />
      <h2 id="index-dialog-title">{{ t('infoBase.lexicalIndex.rebuild') }}</h2>
      <p>{{ t('infoBase.lexicalIndex.rebuildConfirm') }}</p>
      <div class="index-dialog__actions">
        <button type="button" class="flow-button" autofocus @click="rebuildDialog?.close()">
          {{ t('common.cancel') }}
        </button>
        <button type="button" class="flow-button flow-button--primary" @click="confirmRebuild">
          {{ t('infoBase.lexicalIndex.rebuildAction') }}
        </button>
      </div>
    </dialog>
  </main>
</template>

<style lang="scss" scoped src="./index.scss" />
