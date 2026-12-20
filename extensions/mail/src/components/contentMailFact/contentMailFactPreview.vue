<script setup lang="ts">
import { computed } from 'vue'
import type { SolvedContentRendererProps } from '@inkcre/core'
import type { CanonicalEmailAddress, CanonicalMailbox, CanonicalMailFlag } from '../../schema'
import { useMailLabels } from '../labels'

const props =
  defineProps<
    SolvedContentRendererProps<CanonicalEmailAddress | CanonicalMailbox | CanonicalMailFlag>
  >()
const tr = useMailLabels()
const label = computed(() => {
  if ('address' in props.solvedContent) return tr('Email address', '邮箱地址')
  return 'special_uses' in props.solvedContent
    ? tr('Mailbox', '邮件文件夹')
    : tr('Message flag', '邮件标记')
})
</script>

<template>
  <div class="mail-fact">
    <small>{{ label }}</small>
    <strong>{{ 'address' in solvedContent ? solvedContent.address : solvedContent.name }}</strong>
    <span v-if="'description' in solvedContent && solvedContent.description">{{
      solvedContent.description
    }}</span>
    <span v-if="'special_uses' in solvedContent && solvedContent.special_uses.length">{{
      solvedContent.special_uses.join(' · ')
    }}</span>
  </div>
</template>

<style scoped lang="scss">
.mail-fact {
  display: grid;
  gap: sys-var(space, xs);
  min-width: 0;
  overflow-wrap: anywhere;
  color: sys-var(color, text, base);
  strong {
    @include apply-font(label-lg);
  }
  small,
  span {
    @include apply-font(body-sm);
    color: sys-var(color, text, subtle);
  }
}
</style>
