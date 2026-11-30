<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useIntervalFn } from '@vueuse/core'
import { useRoute } from 'vue-router'
import { InkButton, InkDoubleCheck } from '@inkcre/ui-web'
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
const route = useRoute()
const searchQuery = computed(() => ({ q: route.query.q, mode: route.query.mode }))
const heading = ref<HTMLElement>()
const operations = ['maintain', 'rebuild'] as const
type Operation = (typeof operations)[number]
type JobSummary = { latest: Job | undefined; active: Job | undefined }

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

const recent = computed(() =>
  rows.value
    .flatMap(({ operation, job, active, report, canContinue, actionsDisabled }) => {
      const entries = job ? [{ operation, job, report, canContinue, actionsDisabled }] : []
      if (active && active.id !== job?.id) {
        entries.push({ operation, job: active, report: null, canContinue: false, actionsDisabled })
      }
      return entries
    })
    .sort((a, b) => b.job.id - a.job.id)
)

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
onBeforeUnmount(() => connectionGeneration++)
onMounted(() => {
  heading.value?.focus({ preventScroll: true })
  void refresh()
})

const { pause, resume } = useIntervalFn(() => void refresh(), 5000, { immediate: false })
watch(
  () => !readError.value && rows.value.some(({ active }) => active),
  (poll) => (poll ? resume() : pause())
)
</script>

<template>
  <main class="lexical-index">
    <div class="lexical-index__content">
      <header>
        <RouterLink :to="{ name: 'InfoBaseListOverview', query: searchQuery }">
          {{ t('infoBase.lexicalIndex.backToSearch') }}
        </RouterLink>
        <h1 ref="heading" tabindex="-1">{{ t('infoBase.lexicalIndex.title') }}</h1>
      </header>

      <section aria-labelledby="lexical-index-actions">
        <h2 id="lexical-index-actions">{{ t('infoBase.lexicalIndex.actions') }}</h2>
        <ul class="lexical-index__list">
          <li
            v-for="{ operation, active, actionsDisabled } in rows"
            :key="operation"
            class="lexical-index__row"
          >
            <div>
              <h3>{{ t(`infoBase.lexicalIndex.${operation}`) }}</h3>
              <p>{{ t(`infoBase.lexicalIndex.${operation}Description`) }}</p>
              <p v-if="registered && !registered.has(LEXICAL_INDEX_JOB_TYPES[operation])">
                {{ t('infoBase.lexicalIndex.unavailable') }}
              </p>
              <p v-if="submitError === operation" role="alert">
                {{ t('infoBase.lexicalIndex.submitError') }}
              </p>
              <p v-if="active">{{ t('infoBase.lexicalIndex.jobActive') }}</p>
            </div>
            <div v-if="registered?.has(LEXICAL_INDEX_JOB_TYPES[operation])">
              <InkDoubleCheck
                v-if="operation === 'rebuild'"
                :title="t('infoBase.lexicalIndex.rebuild')"
                :message="t('infoBase.lexicalIndex.rebuildConfirm')"
                :confirm-text="t('infoBase.lexicalIndex.confirmRebuild')"
                :cancel-text="t('common.cancel')"
                @confirm="submit(operation, false)"
              >
                <InkButton
                  :text="t('infoBase.lexicalIndex.rebuild')"
                  :is-loading="submitting === operation"
                  :disabled="actionsDisabled"
                />
              </InkDoubleCheck>
              <InkButton
                v-else
                theme="primary"
                :text="t('infoBase.lexicalIndex.runMaintain')"
                :is-loading="submitting === operation"
                :disabled="actionsDisabled"
                @click="submit(operation, false)"
              />
            </div>
          </li>
        </ul>
      </section>

      <section aria-labelledby="lexical-index-recent">
        <header class="lexical-index__section-heading">
          <h2 id="lexical-index-recent">{{ t('infoBase.lexicalIndex.recent') }}</h2>
          <InkButton
            :text="t('common.refresh')"
            :is-loading="loading"
            :disabled="submitting !== null"
            @click="refresh(true)"
          />
        </header>
        <p v-if="readError" role="alert">{{ t('infoBase.lexicalIndex.readError') }}</p>
        <div aria-live="polite">
          <p v-if="loading && !registered">{{ t('common.loading') }}</p>
          <p v-else-if="!readError && !recent.length">{{ t('infoBase.lexicalIndex.noJobs') }}</p>
          <ol v-if="recent.length" class="lexical-index__list">
            <li
              v-for="{ operation, job, report, canContinue, actionsDisabled } in recent"
              :key="job.id"
              class="lexical-index__row"
            >
              <div>
                <h3>{{ t(`infoBase.lexicalIndex.${operation}`) }}</h3>
                <p>
                  <strong>{{ t(`infoBase.lexicalIndex.status.${job.status}`) }}</strong>
                  ·
                  <time :datetime="(job.closed_at ?? job.created_at).toISOString()">
                    {{
                      d(job.closed_at ?? job.created_at, { dateStyle: 'short', timeStyle: 'short' })
                    }}
                  </time>
                </p>
                <p v-if="job.status === JobStatus.PENDING">
                  {{ t('infoBase.lexicalIndex.waiting') }}
                </p>
                <p v-if="report">{{ t('infoBase.lexicalIndex.counts', report) }}</p>
                <p v-if="canContinue">{{ t('infoBase.lexicalIndex.more') }}</p>
              </div>
              <div class="lexical-index__row-actions">
                <RouterLink
                  :to="{
                    name: 'Job',
                    params: { id: job.id },
                    query: { ...searchQuery, from: 'lexical-index' },
                  }"
                  >{{ t('infoBase.lexicalIndex.viewJob', { id: job.id }) }}</RouterLink
                >
                <InkButton
                  v-if="canContinue"
                  :text="t('infoBase.lexicalIndex.continue')"
                  :disabled="actionsDisabled"
                  @click="submit(operation, true)"
                />
              </div>
            </li>
          </ol>
        </div>
      </section>
    </div>
  </main>
</template>

<style lang="scss" scoped>
.lexical-index {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: clamp(24px, 5vw, 64px) clamp(20px, 7vw, 96px);

  &__content {
    width: min(880px, 100%);
    margin-inline: auto;
    display: grid;
    gap: sys-var(space, xl);
  }

  h1 {
    @include apply-font(headline-lg);
    margin: sys-var(space, md) 0 0;
  }

  h2 {
    @include apply-font(title-sm);
    margin: 0;
  }

  h3 {
    @include apply-font(title-sm);
    margin: 0;
  }

  p {
    margin: sys-var(space, xs) 0 0;
    color: sys-var(color, text, subtle);

    strong {
      color: sys-var(color, text, base);
    }
  }

  &__section-heading,
  &__row-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: sys-var(space, sm) sys-var(space, md);
  }

  &__section-heading {
    justify-content: space-between;
  }

  &__list {
    list-style: none;
    margin: sys-var(space, sm) 0 0;
    padding: 0;
  }

  &__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: sys-var(space, sm) sys-var(space, lg);
    padding-block: sys-var(space, md);
    border-top: 1px solid sys-var(color, border, subtle);
  }

  @media (max-width: 600px) {
    &__content {
      gap: sys-var(space, lg);
    }

    &__row {
      grid-template-columns: minmax(0, 1fr);
    }
  }
}
</style>
