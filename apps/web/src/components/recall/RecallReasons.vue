<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RetrievalReason } from '@inkcre/core'
import type { RecallLabels } from './retrieve-recall'

const props = defineProps<{ reasons: RetrievalReason[]; labels: RecallLabels }>()
const { t } = useI18n()

const lines = computed(() => {
  const text = props.reasons.flatMap((reason) => {
    if (reason.kind === 'feature') {
      if (reason.feature === 'semantic') return [t('recall.reasons.semantic')]
      return [
        reason.excerpt
          ? t('recall.reasons.lexicalExcerpt', { excerpt: reason.excerpt })
          : t('recall.reasons.lexical'),
      ]
    }
    if (reason.kind === 'propagation') {
      return [
        t('recall.reasons.propagation', {
          seed: props.labels.get(reason.seed) ?? reason.seed,
          relations: reason.relations
            .map((relation) => props.labels.get(relation) ?? relation)
            .join(' → '),
        }),
      ]
    }
    return []
  })
  return [...new Set(text)]
})
</script>

<template>
  <span v-if="lines.length" class="recall-reasons">
    <span v-for="line in lines" :key="line">{{ line }}</span>
  </span>
</template>

<style scoped lang="scss">
.recall-reasons {
  @include apply-font(body-sm);
  display: grid;
  gap: sys-var(space, xs);
  overflow-wrap: anywhere;
  color: sys-var(color, text, subtle);
}
</style>
