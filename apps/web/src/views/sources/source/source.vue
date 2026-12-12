<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useAsyncState } from '@vueuse/core'
import {
  RouterLink,
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
  useRoute,
  useRouter,
} from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  InkLoading,
  InkSkeleton,
  InkButton,
  InkDialog,
  InkPopup,
  InkDropdown,
  InkInput,
  InkForm,
  InkTabs,
} from '@inkcre/ui-web'
import SourceForm from '@/components/source/sourceForm/sourceForm.vue'
import SchemaConfigEditor from '@/components/schemaConfigEditor/schemaConfigEditor.vue'
import JobCard from '@/components/job/JobCard/JobCard.vue'
import { humanizeCron } from '@/utils/cron'
import { Cron, CronForm, Job, Source } from '@inkcre/core'
import { usePageObjectTitle } from '@/composables/use-page-object-title'
import { useJobCreator } from './use-job-creator'

const defaultSchedule = '0 * * * *'
type CronChange = { kind: 'run' | 'unschedule'; cron: Cron }
type Change = { kind: 'save' | 'delete' | 'schedule' } | CronChange

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const sourceId = computed(() => Number(route.params.id))

function useSourceQuery<T>(read: () => Promise<T>, initial: T) {
  const query = useAsyncState(read, initial, { onError: () => undefined })
  watch(sourceId, () => void query.executeImmediate())
  return query
}

const {
  state: source,
  isLoading: sourceLoading,
  error: sourceLoadError,
  executeImmediate: loadSource,
} = useSourceQuery(() => Source.get(sourceId.value), null)
const {
  state: jobs,
  isLoading: jobsLoading,
  error: jobsError,
  executeImmediate: loadJobs,
} = useSourceQuery(() => Job.getBySource(sourceId.value), [])
const {
  state: crons,
  isLoading: cronsLoading,
  error: cronsError,
  executeImmediate: loadCrons,
} = useSourceQuery(() => Cron.getBySource(sourceId.value), [])
const draft = ref<Source | null>(null)
const sourceFeedback = ref<'saved' | 'failed' | null>(null)
watch(source, (value) => {
  if (!value) sourceFeedback.value = null
  draft.value = value && Source.parse(value)
})
const deleteOpen = ref(false)
const deleteError = ref('')
const lastJob = computed(() => jobs.value[0])
const runningJob = computed(() => jobs.value.find((job) => !job.isTerminal))
const enabledCronCount = computed(() => crons.value.filter((cron) => cron.enabled).length)

usePageObjectTitle(
  computed(() =>
    source.value?.id === sourceId.value ? source.value.nickname || undefined : undefined
  )
)

const editor = useTemplateRef('editor')

const {
  jobKind,
  jobConfig,
  jobValidation,
  jobError,
  jobSaving,
  newJobOpen,
  canCreateJob,
  onNewJob,
  onCloseJob,
  onCreateJob,
} = useJobCreator({
  sourceId,
  jobs,
  isBusy: () => busy.value,
  onCreated: (job) => router.push(`/jobs/${job.id}`),
})

const pending = shallowRef<Change | null>(null)
const activeCron = computed(() =>
  pending.value && 'cron' in pending.value ? pending.value.cron : null
)
const busy = computed(
  () =>
    sourceLoading.value ||
    jobsLoading.value ||
    cronsLoading.value ||
    jobSaving.value ||
    !!pending.value
)
const newCronOpen = ref(false)
const cronSchedule = ref(defaultSchedule)
const cronToDelete = shallowRef<Cron | null>(null)
const cronError = ref('')
const cronCreateError = ref('')

function onNewCron() {
  cronSchedule.value = defaultSchedule
  cronCreateError.value = ''
  newCronOpen.value = true
}

function onCloseCron() {
  if (pending.value?.kind === 'schedule') return
  if (cronSchedule.value !== defaultSchedule && !window.confirm(t('source.discardChanges'))) return
  newCronOpen.value = false
}

function onRequestDeleteCron(cron: Cron) {
  if (busy.value) return
  cronError.value = ''
  cronToDelete.value = cron
}

async function changeCron(action: CronChange) {
  if (busy.value) return
  pending.value = action
  cronError.value = ''
  const { cron } = action
  try {
    if (action.kind === 'run') await cron.runNow()
    else {
      await cron.delete()
      crons.value = crons.value.filter((item) => item.id !== cron.id)
      cronToDelete.value = null
    }
  } catch {
    cronError.value = t(action.kind === 'run' ? 'source.runFailed' : 'source.deleteFailed')
  } finally {
    pending.value = null
  }
}

async function onCreateCron() {
  if (busy.value) return
  pending.value = { kind: 'schedule' }
  cronCreateError.value = ''
  try {
    const created = await new CronForm({
      schedule: cronSchedule.value,
      enabled: true,
      job_type: 'core.source.collect.v1',
      job_parameters: { source: sourceId.value },
      job_timeout_seconds: null,
    }).create()
    crons.value = [...crons.value, created]
    newCronOpen.value = false
  } catch {
    cronCreateError.value = t('source.scheduleFailed')
  } finally {
    pending.value = null
  }
}

const tabIds = ['overview', 'config', 'schedules', 'jobs'] as const
const activeTab = ref<(typeof tabIds)[number]>('overview')
const sourceTabs = useTemplateRef('sourceTabs')
const tabs = computed(() => tabIds.map((value) => ({ value, label: t(`source.tab.${value}`) })))

function canLeave(): boolean {
  const dirty =
    Boolean(draft.value && editor.value?.isDirty) ||
    (newJobOpen.value && jobConfig.value !== '{}') ||
    (newCronOpen.value && cronSchedule.value !== defaultSchedule)
  return !busy.value && (!dirty || window.confirm(t('source.discardChanges')))
}
onBeforeRouteLeave(canLeave)
onBeforeRouteUpdate((to) => to.params.id === route.params.id || canLeave())

async function onSaveSource() {
  if (busy.value || !draft.value || !editor.value?.canSave) return
  pending.value = { kind: 'save' }
  sourceFeedback.value = null
  try {
    source.value = await Source.parse({ ...draft.value, config: editor.value.readConfig() }).save()
    sourceFeedback.value = 'saved'
  } catch {
    sourceFeedback.value = 'failed'
  } finally {
    pending.value = null
  }
}

function onRequestDeleteSource() {
  if (busy.value) return
  deleteError.value = ''
  deleteOpen.value = true
}

async function onDeleteSource() {
  if (busy.value || !source.value) return
  pending.value = { kind: 'delete' }
  deleteError.value = ''
  try {
    await source.value.delete()
  } catch {
    deleteError.value = t('source.deleteFailed')
    return
  } finally {
    pending.value = null
  }
  deleteOpen.value = false
  draft.value = null
  await router.push('/sources')
}
</script>

<template>
  <main class="source-view">
    <nav :aria-label="t('common.back')">
      <RouterLink :to="{ path: '/sources', hash: `#source-${sourceId}` }" class="source-view__back">
        <span aria-hidden="true">←</span> {{ t('source.backToSources') }}
      </RouterLink>
    </nav>
    <div
      v-if="sourceLoading"
      class="source-view__skeleton"
      role="status"
      :aria-label="t('common.loading')"
    >
      <InkSkeleton style="width: 40%; height: 1.5rem" /><InkSkeleton style="width: 65%" />
    </div>
    <div v-else-if="sourceLoadError" class="source-view__feedback">
      <p role="alert" class="text-feedback-error">{{ t('source.detailFailed') }}</p>
      <InkButton :text="t('source.retry')" theme="subtle" @click="loadSource" />
    </div>
    <template v-else-if="source && draft">
      <header class="source-view__header">
        <h1>{{ source.nickname || t('source.unnamed') }}</h1>
        <div class="source-view__metadata">
          <code class="source-view__type">{{ source.type }}</code>
          <span class="source-view__id">#{{ source.id }}</span>
        </div>
      </header>

      <InkTabs
        ref="sourceTabs"
        v-model="activeTab"
        :tabs="tabs"
        :label="t('source.tab.overview')"
        class="source-view__tabs"
      />

      <div class="source-view__tab-content">
        <section
          :id="sourceTabs?.getPanelId(activeTab)"
          class="source-view__tab-panel"
          role="tabpanel"
          :aria-labelledby="sourceTabs?.getTabId(activeTab)"
        >
          <div v-if="activeTab === 'overview'" class="source-view__overview-grid">
            <div class="source-view__overview-card">
              <h3>{{ t('source.info') }}</h3>
              <dl class="source-view__overview-list">
                <div>
                  <dt>{{ t('source.nickname') }}</dt>
                  <dd>{{ source.nickname || t('source.unnamed') }}</dd>
                </div>
                <div>
                  <dt>{{ t('source.type') }}</dt>
                  <dd>
                    <code>{{ source.type }}</code>
                  </dd>
                </div>
                <div>
                  <dt>{{ t('source.id') }}</dt>
                  <dd>#{{ source.id }}</dd>
                </div>
                <div>
                  <dt>{{ t('source.created') }}</dt>
                  <dd>{{ source.created_at?.toLocaleString() }}</dd>
                </div>
                <div>
                  <dt>{{ t('source.updated') }}</dt>
                  <dd>{{ source.updated_at?.toLocaleString() }}</dd>
                </div>
              </dl>
            </div>

            <div class="source-view__overview-card">
              <h3>{{ t('source.lastRun') }}</h3>
              <div v-if="lastJob" class="source-view__last-job">
                <div class="source-view__last-job-status">
                  <span
                    class="source-view__status-dot"
                    :class="`source-view__status-dot--${lastJob.status.toLowerCase()}`"
                  />
                  <span>{{ lastJob.status }}</span>
                </div>
                <div class="source-view__last-job-time">
                  {{ lastJob.created_at.toLocaleString() }}
                </div>
                <RouterLink :to="`/jobs/${lastJob.id}`" class="source-view__last-job-link">
                  {{ t('source.view') }} →
                </RouterLink>
              </div>
              <p v-else class="source-view__no-data">{{ t('source.noJobs') }}</p>
            </div>

            <div class="source-view__overview-card">
              <h3>{{ t('source.tab.schedules') }}</h3>
              <div class="source-view__stat-row">
                <span class="source-view__stat-value">{{ crons.length }}</span>
                <span class="source-view__stat-label">{{ t('source.schedules') }}</span>
              </div>
              <div class="source-view__stat-row">
                <span class="source-view__stat-value">{{ enabledCronCount }}</span>
                <span class="source-view__stat-label">{{ t('source.enabled') }}</span>
              </div>
              <div v-if="crons.length" class="source-view__cron-preview">
                <code>{{ crons[0].schedule }}</code>
                <span>({{ t(`source.cronHuman.${humanizeCron(crons[0].schedule)}`) }})</span>
              </div>
            </div>

            <div class="source-view__overview-card">
              <h3>{{ t('source.tab.jobs') }}</h3>
              <div class="source-view__stat-row">
                <span class="source-view__stat-value">{{ jobs.length }}</span>
                <span class="source-view__stat-label">{{ t('source.jobs') }}</span>
              </div>
              <div v-if="runningJob" class="source-view__running-job">
                <span class="source-view__status-dot source-view__status-dot--running" />
                <span>{{ t('source.checkOpenJob') }}</span>
                <RouterLink :to="`/jobs/${runningJob.id}`">{{ t('source.view') }}</RouterLink>
              </div>
            </div>
          </div>

          <div
            v-if="activeTab === 'config' || editor?.isDirty"
            v-show="activeTab === 'config'"
            class="source-view__config-section"
          >
            <h2>{{ t('source.editConfig') }}</h2>
            <SourceForm ref="editor" :model-value="draft" :disabled="busy" @submit="onSaveSource">
              <p v-if="sourceFeedback === 'failed'" role="alert" class="text-feedback-error">
                {{ t('common.saveFailed') }}
              </p>
              <p v-else-if="sourceFeedback === 'saved' && !editor?.isDirty" role="status">
                {{ t('source.saved') }}
              </p>
              <div class="source-view__actions">
                <InkButton
                  :text="t('source.delete')"
                  theme="danger"
                  size="sm"
                  :disabled="busy"
                  @click="onRequestDeleteSource"
                />
                <InkButton
                  :text="t('common.save')"
                  theme="primary"
                  native-type="submit"
                  :is-loading="pending?.kind === 'save'"
                  :disabled="
                    !editor?.canSave || !editor?.isDirty || (busy && pending?.kind !== 'save')
                  "
                />
              </div>
            </SourceForm>
          </div>

          <div v-if="activeTab === 'schedules'" class="source-view__schedules-section">
            <div class="source-view__section-header">
              <h2>{{ t('source.schedules') }}</h2>
              <InkButton
                :text="t('source.addSchedule')"
                theme="subtle"
                size="sm"
                :disabled="busy"
                @click="onNewCron"
              />
            </div>
            <InkLoading
              v-if="cronsLoading"
              variant="spinner"
              size="xs"
              :label="t('common.loading')"
            />
            <div v-else-if="cronsError" class="source-view__feedback">
              <p role="alert" class="text-feedback-error">{{ t('source.schedulesFailed') }}</p>
              <InkButton :text="t('source.retry')" theme="subtle" size="sm" @click="loadCrons" />
            </div>
            <p v-else-if="!crons.length">{{ t('source.noSchedules') }}</p>
            <div v-else class="source-view__cron-list">
              <div v-for="cron in crons" :key="cron.id" class="source-view__cron-item">
                <div class="source-view__cron-info">
                  <code>{{ cron.schedule }}</code>
                  <span class="source-view__cron-human">{{
                    t(`source.cronHuman.${humanizeCron(cron.schedule)}`)
                  }}</span>
                </div>
                <span
                  class="source-view__cron-status"
                  :class="{ 'source-view__cron-status--enabled': cron.enabled }"
                >
                  {{ t(cron.enabled ? 'source.enabled' : 'source.disabled') }}
                </span>
                <div class="source-view__cron-actions">
                  <InkButton
                    :text="t('source.runNow')"
                    theme="subtle"
                    size="sm"
                    :is-loading="pending?.kind === 'run' && activeCron?.id === cron.id"
                    :disabled="busy && activeCron?.id !== cron.id"
                    @click="changeCron({ kind: 'run', cron })"
                  />
                  <InkButton
                    :text="t('source.delete')"
                    theme="subtle"
                    size="sm"
                    :disabled="busy"
                    @click="onRequestDeleteCron(cron)"
                  />
                </div>
              </div>
            </div>
            <p v-if="cronError && !cronToDelete" role="alert" class="text-feedback-error">
              {{ cronError }}
            </p>
          </div>

          <div v-if="activeTab === 'jobs'" class="source-view__jobs-section">
            <div class="source-view__section-header">
              <h2>{{ t('source.jobs') }}</h2>
              <InkButton
                :text="t('source.newJob')"
                theme="subtle"
                size="sm"
                :disabled="busy || !source.type"
                @click="onNewJob"
              />
            </div>
            <InkLoading
              v-if="jobsLoading"
              variant="spinner"
              size="xs"
              :label="t('source.jobsLoading')"
            />
            <div v-else-if="jobsError" class="source-view__feedback">
              <p role="alert" class="text-feedback-error">{{ t('source.jobsFailed') }}</p>
              <InkButton :text="t('source.retry')" theme="subtle" size="sm" @click="loadJobs" />
            </div>
            <p v-else-if="!jobs.length">{{ t('source.noJobs') }}</p>
            <div v-else class="source-view__job-list">
              <RouterLink
                v-for="job in jobs"
                :key="job.id"
                :to="`/jobs/${job.id}`"
                class="source-view__job-link"
                ><JobCard :job="job"
              /></RouterLink>
            </div>
          </div>
        </section>
      </div>
    </template>

    <InkDialog
      v-model="deleteOpen"
      :title="t('source.deleteConfirmTitle')"
      :confirm-text="t('source.delete')"
      :cancel-text="t('common.cancel')"
      :is-loading="pending?.kind === 'delete'"
      @confirm="onDeleteSource"
    >
      <p>{{ t('source.deleteConfirmMessage') }}</p>
      <p v-if="deleteError" role="alert" class="text-feedback-error">{{ deleteError }}</p>
    </InkDialog>

    <InkPopup
      :open="newJobOpen"
      :title="t('source.newJobTitle')"
      @update:open="!$event && onCloseJob()"
    >
      <InkForm @submit="onCreateJob">
        <p class="source-view__popup-description">{{ t('source.newJobDescription') }}</p>
        <InkDropdown
          v-model="jobKind"
          :label="t('source.collectionIntent')"
          :options="[
            { value: 'ordinary', label: t('source.ordinary') },
            { value: 'backfill', label: t('source.backfill') },
          ]"
        />
        <SchemaConfigEditor
          v-model="jobConfig"
          :label="t('source.config')"
          @validation="jobValidation = $event"
        />
        <p v-if="jobError" role="alert" class="text-feedback-error">{{ jobError }}</p>
        <div class="source-view__popup-actions">
          <InkButton :text="t('common.cancel')" theme="subtle" @click="onCloseJob" />
          <InkButton
            :text="t('source.createJob')"
            theme="primary"
            native-type="submit"
            :is-loading="jobSaving"
            :disabled="!canCreateJob || busy"
          />
        </div>
      </InkForm>
    </InkPopup>

    <InkPopup
      :open="newCronOpen"
      :title="t('source.addSchedule')"
      @update:open="!$event && onCloseCron()"
    >
      <InkForm @submit="onCreateCron">
        <InkInput
          v-model="cronSchedule"
          :label="t('source.cronSchedule')"
          placeholder="0 * * * *"
        />
        <p v-if="cronCreateError" role="alert" class="text-feedback-error">{{ cronCreateError }}</p>
        <div class="source-view__popup-actions">
          <InkButton :text="t('common.cancel')" theme="subtle" @click="onCloseCron" />
          <InkButton
            :text="t('source.addSchedule')"
            theme="primary"
            native-type="submit"
            :is-loading="pending?.kind === 'schedule'"
            :disabled="busy"
          />
        </div>
      </InkForm>
    </InkPopup>

    <InkDialog
      :model-value="cronToDelete !== null"
      :title="t('source.deleteSchedule')"
      :is-loading="pending?.kind === 'unschedule'"
      :confirm-text="t('source.delete')"
      :cancel-text="t('common.cancel')"
      @confirm="cronToDelete && changeCron({ kind: 'unschedule', cron: cronToDelete })"
      @update:model-value="cronToDelete = null"
    >
      <p>{{ t('source.deleteScheduleMessage') }}</p>
      <p v-if="cronError" role="alert" class="text-feedback-error">{{ cronError }}</p>
    </InkDialog>
  </main>
</template>

<style lang="scss" scoped src="./source.scss" />
