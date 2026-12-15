<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import type { CanonicalEmailAddress, CanonicalMailbox, CanonicalMailFlag } from '../../schema'
import { useMailLabels } from '../labels'
import ContentMailFactPreview from './contentMailFactPreview.vue'

const props =
  defineProps<
    SolvedContentRendererProps<CanonicalEmailAddress | CanonicalMailbox | CanonicalMailFlag>
  >()
const tr = useMailLabels()
</script>

<template>
  <article>
    <ContentMailFactPreview v-bind="props" />
    <a
      v-if="'address' in solvedContent"
      :href="'mailto:' + encodeURIComponent(solvedContent.address).replace('%40', '@')"
      >{{ tr('Compose email', '写邮件') }}</a
    >
    <details v-else-if="'mailbox_id' in solvedContent && solvedContent.mailbox_id">
      <summary>{{ tr('Mailbox ID', '文件夹标识') }}</summary>
      {{ solvedContent.mailbox_id }}
    </details>
  </article>
</template>

<style scoped lang="scss">
article {
  display: grid;
  gap: sys-var(space, md);
  overflow-wrap: anywhere;
  justify-items: start;
}
a,
summary {
  @include apply-font(body-sm);
  color: sys-var(color, text, base);
  cursor: pointer;
}
</style>
