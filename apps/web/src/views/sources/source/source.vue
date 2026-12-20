<script setup lang="ts">
import { computed, reactive, ref, shallowRef, useTemplateRef } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { RouterLink, onBeforeRouteLeave, onBeforeRouteUpdate, useRouter } from 'vue-router'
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
import type { Cron, Source } from '@inkcre/core'
import {
  sourceCrons,
  sourceJobs,
  sourceQuery,
  sourcesQuery,
  useJobSubmission,
} from '@/queries/sources'
import { usePageObjectTitle } from '@/composables/use-page-object-title'
import { useJobCreator } from './use-job-creator'

const { sourceId } = defineProps<{ sourceId: number }>()
const router = useRouter()
const { t } = useI18n()
const client = useQueryClient()
const {
  data: source,
  isFetching: sourceLoading,
  error: sourceLoadError,
  refetch: loadSource,
} = useQuery(sourceQuery(sourceId))
const activity = reactive(useQuery(sourceJobs(sourceId)))
const schedules = reactive(useQuery(sourceCrons(sourceId)))
const panels = [
  { tab: 'jobs', query: activity, loading: 'source.jobsLoading', failed: 'source.jobsFailed' },
  {
    tab: 'schedules',
    query: schedules,
    loading: 'common.loading',
    failed: 'source.schedulesFailed',
  },
] as const
const enabledCronCount = computed(() => schedules.data?.filter((cron) => cron.enabled).length)

usePageObjectTitle(computed(() => source.value?.nickname || undefined))

const editor = useTemplateRef('editor')
const run = reactive(useJobSubmission(sourceId, (cron: Cron) => cron.runNow()))

type Deletion = { kind: 'source'; item: Source } | { kind: 'schedule'; item: Cron }
const deletion = shallowRef<Deletion>()
const remove = reactive(useMutation({ mutationFn: ({ item }: Deletion) => item.delete() }))
function closeDelete() {
  remove.reset()
  deletion.value = undefined
}
function onDeleted(_: void, target: Deletion) {
  deletion.value = undefined
  if (target.kind === 'schedule') {
    void client.invalidateQueries(sourceCrons(sourceId))
    return
  }
  client.removeQueries(sourcesQuery)
  client.removeQueries(sourceQuery(sourceId))
  void router.push('/sources')
}
const blocked = computed(() => editor.value?.saving || remove.isPending || run.isPending)
const creator = useJobCreator(sourceId, blocked, (id) => router.push(`/jobs/${id}`))
const busy = computed(() => blocked.value || creator.saving)

const tabIds = ['overview', 'config', 'schedules', 'jobs'] as const
const activeTab = ref<(typeof tabIds)[number]>('overview')
const sourceTabs = useTemplateRef('sourceTabs')
const tabs = computed(() => tabIds.map((value) => ({ value, label: t(`source.tab.${value}`) })))

function canLeave(): boolean {
  if (remove.isSuccess && remove.variables?.kind === 'source') return true
  const dirty = editor.value?.isDirty || creator.dirty
  return !busy.value && (!dirty || window.confirm(t('source.discardChanges')))
}
onBeforeRouteLeave(canLeave)
onBeforeRouteUpdate((to, from) => to.params.id === from.params.id || canLeave())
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
      <InkButton :text="t('source.retry')" theme="subtle" @click="loadSource()" />
    </div>
    <template v-else-if="source">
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
          <template v-for="{ tab, query, loading, failed } in panels" :key="tab">
            <template v-if="!query.isSuccess && (activeTab === 'overview' || activeTab === tab)">
              <InkLoading v-if="query.isFetching" variant="spinner" size="xs" :label="t(loading)" />
              <div v-else class="source-view__feedback">
                <p role="alert" class="text-feedback-error">{{ t(failed) }}</p>
                <InkButton
                  :text="t('source.retry')"
                  theme="subtle"
                  size="sm"
                  @click="query.refetch()"
                />
              </div>
            </template>
          </template>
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

            <div v-if="activity.isSuccess" class="source-view__overview-card">
              <h3>{{ t('source.lastRun') }}</h3>
              <div v-if="activity.data.lastJob" class="source-view__last-job">
                <div class="source-view__last-job-status">
                  <span
                    class="source-view__status-dot"
                    :class="`source-view__status-dot--${activity.data.lastJob.status.toLowerCase()}`"
                  />
                  <span>{{ activity.data.lastJob.status }}</span>
                </div>
                <div class="source-view__last-job-time">
                  {{ activity.data.lastJob.created_at.toLocaleString() }}
                </div>
                <RouterLink
                  :to="`/jobs/${activity.data.lastJob.id}`"
                  class="source-view__last-job-link"
                >
                  {{ t('source.view') }} →
                </RouterLink>
              </div>
              <p v-else class="source-view__no-data">{{ t('source.noJobs') }}</p>
            </div>

            <div v-if="schedules.isSuccess" class="source-view__overview-card">
              <h3>{{ t('source.tab.schedules') }}</h3>
              <div class="source-view__stat-row">
                <span class="source-view__stat-value">{{ schedules.data.length }}</span>
                <span class="source-view__stat-label">{{ t('source.schedules') }}</span>
              </div>
              <div class="source-view__stat-row">
                <span class="source-view__stat-value">{{ enabledCronCount }}</span>
                <span class="source-view__stat-label">{{ t('source.enabled') }}</span>
              </div>
              <div v-if="schedules.data[0]" class="source-view__cron-preview">
                <code>{{ schedules.data[0].schedule }}</code>
                <span
                  >({{ t(`source.cronHuman.${humanizeCron(schedules.data[0].schedule)}`) }})</span
                >
              </div>
            </div>

            <div v-if="activity.isSuccess" class="source-view__overview-card">
              <h3>{{ t('source.tab.jobs') }}</h3>
              <div class="source-view__stat-row">
                <span class="source-view__stat-value">{{ activity.data.jobs.length }}</span>
                <span class="source-view__stat-label">{{ t('source.jobs') }}</span>
              </div>
              <div v-if="activity.data.runningJob" class="source-view__running-job">
                <span class="source-view__status-dot source-view__status-dot--running" />
                <span>{{ t('source.checkOpenJob') }}</span>
                <RouterLink :to="`/jobs/${activity.data.runningJob.id}`">{{
                  t('source.view')
                }}</RouterLink>
              </div>
            </div>
          </div>

          <div
            v-if="activeTab === 'config' || editor?.isDirty"
            v-show="activeTab === 'config'"
            class="source-view__config-section"
          >
            <h2>{{ t('source.editConfig') }}</h2>
            <SourceForm ref="editor" :source="source" :disabled="busy">
              <InkButton
                :text="t('source.delete')"
                theme="danger"
                size="sm"
                :disabled="busy"
                @click="deletion = { kind: 'source', item: source }"
              />
            </SourceForm>
          </div>

          <div
            v-if="activeTab === 'schedules' && schedules.isSuccess"
            class="source-view__schedules-section"
          >
            <div class="source-view__section-header">
              <h2>{{ t('source.schedules') }}</h2>
              <InkButton
                :text="t('source.addSchedule')"
                theme="subtle"
                size="sm"
                :disabled="busy"
                @click="creator.open('schedule')"
              />
            </div>
            <p v-if="!schedules.data.length">{{ t('source.noSchedules') }}</p>
            <div v-else class="source-view__cron-list">
              <div v-for="cron in schedules.data" :key="cron.id" class="source-view__cron-item">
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
                    :is-loading="run.isPending && run.variables?.id === cron.id"
                    :disabled="busy"
                    @click="run.mutate(cron)"
                  />
                  <InkButton
                    :text="t('source.delete')"
                    theme="subtle"
                    size="sm"
                    :disabled="busy"
                    @click="deletion = { kind: 'schedule', item: cron }"
                  />
                </div>
              </div>
            </div>
            <p v-if="run.isError" role="alert" class="text-feedback-error">
              {{ t('source.runFailed') }}
            </p>
          </div>

          <div v-if="activeTab === 'jobs' && activity.isSuccess" class="source-view__jobs-section">
            <div class="source-view__section-header">
              <h2>{{ t('source.jobs') }}</h2>
              <InkButton
                :text="t('source.newJob')"
                theme="subtle"
                size="sm"
                :disabled="busy || !source.type"
                @click="creator.open('job')"
              />
            </div>
            <p v-if="!activity.data.jobs.length">{{ t('source.noJobs') }}</p>
            <div v-else class="source-view__job-list">
              <RouterLink
                v-for="job in activity.data.jobs"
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
      :model-value="!!deletion"
      @update:model-value="closeDelete"
      :title="
        t(deletion?.kind === 'schedule' ? 'source.deleteSchedule' : 'source.deleteConfirmTitle')
      "
      :confirm-text="t('source.delete')"
      :cancel-text="t('common.cancel')"
      :is-loading="remove.isPending"
      @confirm="deletion && remove.mutate(deletion, { onSuccess: onDeleted })"
    >
      <p>
        {{
          t(
            deletion?.kind === 'schedule'
              ? 'source.deleteScheduleMessage'
              : 'source.deleteConfirmMessage'
          )
        }}
      </p>
      <p v-if="remove.isError" role="alert" class="text-feedback-error">
        {{ t('source.deleteFailed') }}
      </p>
    </InkDialog>

    <InkPopup
      :open="!!creator.draft"
      :title="t(creator.draft?.kind === 'job' ? 'source.newJobTitle' : 'source.addSchedule')"
      @update:open="!$event && creator.close()"
    >
      <InkForm v-if="creator.draft" @submit="creator.submit">
        <template v-if="creator.draft.kind === 'job'">
          <p class="source-view__popup-description">{{ t('source.newJobDescription') }}</p>
          <InkDropdown
            v-model="creator.draft.intent"
            :label="t('source.collectionIntent')"
            :options="[
              { value: 'ordinary', label: t('source.ordinary') },
              { value: 'backfill', label: t('source.backfill') },
            ]"
          />
          <SchemaConfigEditor
            v-model="creator.draft.config"
            :label="t('source.config')"
            @validated="creator.draft?.kind === 'job' && (creator.draft.validated = $event)"
          />
        </template>
        <InkInput
          v-else
          v-model="creator.draft.schedule"
          :label="t('source.cronSchedule')"
          placeholder="0 * * * *"
        />
        <p v-if="creator.error" role="alert" class="text-feedback-error">{{ creator.error }}</p>
        <div class="source-view__popup-actions">
          <InkButton :text="t('common.cancel')" theme="subtle" @click="creator.close" />
          <InkButton
            :text="t(creator.draft.kind === 'job' ? 'source.createJob' : 'source.addSchedule')"
            theme="primary"
            native-type="submit"
            :is-loading="creator.saving"
            :disabled="!creator.canSubmit"
          />
        </div>
      </InkForm>
    </InkPopup>
  </main>
</template>

<style lang="scss" scoped src="./source.scss" />
