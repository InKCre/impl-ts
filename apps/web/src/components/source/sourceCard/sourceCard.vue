<script setup lang="ts">
import { reactive } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { RouterLink, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { InkButton } from '@inkcre/ui-web'
import type { Source } from '@inkcre/core'
import { sourceJobs, useStartCollection } from '@/queries/sources'

const props = defineProps<{ source: Source }>()
const { t } = useI18n()
const router = useRouter()
const activity = reactive(useQuery(sourceJobs(props.source.id)))
const { mutate, isPending: running, isError: runError } = useStartCollection(props.source.id)

function onRunNow() {
  mutate(
    { intent: 'ordinary', config: '{}' },
    {
      onSuccess: (job) => router.push(`/jobs/${job.id}`),
    }
  )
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
      <div v-if="activity.data?.lastJob" class="source-card__last-job">
        <span
          class="source-card__status-dot"
          :class="`source-card__status-dot--${activity.data.lastJob.status.toLowerCase()}`"
        />
        <span class="source-card__last-job-time">{{
          activity.data.lastJob.created_at?.toLocaleString()
        }}</span>
      </div>
    </div>
    <div class="source-card__operations">
      <span v-if="activity.isFetching" role="status" class="source-card__loading">{{
        t('source.jobsLoading')
      }}</span>
      <template v-else-if="activity.isError">
        <span role="alert" class="text-feedback-error">{{ t('source.jobsFailed') }}</span>
        <InkButton :text="t('source.retry')" theme="subtle" size="sm" @click="activity.refetch()" />
      </template>
      <RouterLink
        v-else-if="activity.data?.runningJob"
        :to="`/jobs/${activity.data.runningJob.id}`"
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
      {{ t('source.runFailed') }}
    </p>
  </article>
</template>

<style lang="scss" scoped src="./sourceCard.scss" />
