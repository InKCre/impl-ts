<script setup lang="ts">
import { ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { InkButton } from '@inkcre/ui-web'
import { type Job, JobManager, type Source } from '@inkcre/core'
import { useSourceJobs } from '@/composables/use-source-jobs'

const props = defineProps<{ source: Source }>()
const { t } = useI18n()
const router = useRouter()
const { jobs, lastJob, runningJob, jobsLoading, jobsReady, loadJobs } = useSourceJobs(
  props.source.id
)
watch(
  () => props.source,
  () => void loadJobs()
)

const running = ref(false)
const runError = ref('')

async function onRunNow() {
  if (running.value) return
  running.value = true
  runError.value = ''
  let job: Job
  try {
    job = await JobManager.create('core.source.collect.v1', {
      source: props.source.id,
      config: {},
    })
  } catch {
    runError.value = t('source.runFailed')
    await loadJobs()
    return
  } finally {
    running.value = false
  }
  jobs.value = [job, ...jobs.value]
  await router.push(`/jobs/${job.id}`)
}
</script>

<template>
  <article class="source-card">
    <div class="source-card__identity">
      <RouterLink :to="`/sources/${source.id}`" class="source-card__name">{{
        source.nickname || t('source.unnamed')
      }}</RouterLink>
      <div class="source-card__metadata">
        <code class="source-card__type">{{ source.type }}</code>
        <span class="source-card__id">#{{ source.id }}</span>
      </div>
      <div v-if="lastJob" class="source-card__last-job">
        <span
          class="source-card__status-dot"
          :class="`source-card__status-dot--${lastJob.status.toLowerCase()}`"
        />
        <span class="source-card__last-job-time">{{ lastJob.created_at?.toLocaleString() }}</span>
      </div>
    </div>
    <div class="source-card__operations">
      <span v-if="jobsLoading" role="status" class="source-card__loading">{{
        t('source.jobsLoading')
      }}</span>
      <template v-else-if="!jobsReady">
        <span role="alert" class="text-feedback-error">{{ t('source.jobsFailed') }}</span>
        <InkButton :text="t('source.retry')" theme="subtle" size="sm" @click="loadJobs()" />
      </template>
      <RouterLink
        v-else-if="runningJob"
        :to="`/jobs/${runningJob.id}`"
        class="source-card__running-link"
      >
        <span class="source-card__status-dot source-card__status-dot--running" />
        {{ t('source.checkOpenJob') }}
      </RouterLink>
      <InkButton
        v-else
        :text="t('source.runNow')"
        theme="subtle"
        size="sm"
        :is-loading="running"
        @click="onRunNow"
      />
    </div>
    <p v-if="runError" role="alert" class="source-card__error text-feedback-error">
      {{ runError }}
    </p>
  </article>
</template>

<style lang="scss" scoped src="./sourceCard.scss" />
