<script setup lang="ts">
import type { Job } from '@inkcre/core'
import { useI18n } from 'vue-i18n'

type JobStatusValue = Job['status']

defineProps<{ status: JobStatusValue }>()
const { t } = useI18n()
const icons: Record<JobStatusValue, string> = {
  pending: 'i-mdi-clock-outline',
  running: 'i-mdi-progress-clock',
  finished: 'i-mdi-check-circle-outline',
  failed: 'i-mdi-alert-circle-outline',
  timed_out: 'i-mdi-timer-off-outline',
  aborted: 'i-mdi-stop-circle-outline',
}
</script>

<template>
  <span class="job-badge" :data-status="status" role="status">
    <span :class="icons[status]" aria-hidden="true" />
    {{ t(`job.lifecycle.${status}`) }}
  </span>
</template>

<style lang="scss" scoped>
.job-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  inline-size: fit-content;
  min-block-size: 1.7rem;
  padding-inline: 0.45rem;
  font-size: 0.8125rem;
  font-weight: 650;
  color: var(--status-color, var(--flow-muted));
  background: color-mix(in srgb, currentColor 9%, var(--flow-surface));

  &[data-status='pending'] {
    --status-color: light-dark(#795000, #f2c377);
  }

  &[data-status='running'] {
    --status-color: light-dark(#235384, #abd3ff);
  }

  &[data-status='finished'] {
    --status-color: var(--flow-accent);
  }

  &[data-status='failed'],
  &[data-status='timed_out'] {
    --status-color: light-dark(#a13124, #ffab9d);
  }
}
</style>
