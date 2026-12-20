<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { type Job, JobStatus } from '@inkcre/core'
import dayjs from 'dayjs'

const props = defineProps<{ job: Job }>()
const emit = defineEmits<{ click: [] }>()
const { t } = useI18n()

const failed = computed(
  () => props.job.status === JobStatus.TIMED_OUT || props.job.status === JobStatus.FAILED
)
</script>

<template>
  <div class="job-card" @click="emit('click')">
    <div class="job-card__header">
      <span class="job-card__id">#{{ job.id }}</span>
      <span class="job-card__status" :class="{ 'status--failed': failed }">
        {{ job.status }}
      </span>
    </div>
    <div class="job-card__dates">
      <span class="job-card__date">
        {{ t('job.createdAt') }}: {{ dayjs(job.created_at).format('YYYY-MM-DD HH:mm:ss') }}
      </span>
    </div>
  </div>
</template>

<style lang="scss" scoped src="./JobCard.scss" />
