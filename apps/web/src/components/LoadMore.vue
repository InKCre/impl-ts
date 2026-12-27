<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { InkButton } from '@inkcre/ui-web'

defineProps<{
  state: { next: unknown; loading: boolean; failed: boolean }
  label?: string
  disabled?: boolean
}>()
defineEmits<{ load: [] }>()
const { t } = useI18n()
</script>

<template>
  <div v-if="state.next != null" class="load-more">
    <span v-if="state.failed" role="alert">{{ t('common.loadMoreFailed') }}</span>
    <InkButton
      theme="subtle"
      size="sm"
      :text="state.failed ? t('common.retry') : (label ?? t('common.loadMore'))"
      :disabled="disabled || state.loading"
      :is-loading="state.loading"
      @click="$emit('load')"
    />
  </div>
</template>

<style scoped lang="scss">
.load-more {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: sys-var(space, sm);
}
</style>
