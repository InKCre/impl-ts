<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { LexicalEvidenceSchema, type RetrievalReason } from '@inkcre/core'
import type { RecallLabels } from './retrieve-recall'

const props = defineProps<{ reasons: RetrievalReason[]; labels: RecallLabels }>()
const { t } = useI18n()

const matchCounts = computed(() => [
  ...new Set(
    props.reasons.flatMap((reason) => {
      if (
        reason.kind !== 'feature' ||
        reason.matches_total == null ||
        reason.matches_shown == null
      ) {
        return []
      }
      return t('recall.reasons.matchCount', {
        total: reason.matches_total,
        shown: reason.matches_shown,
      })
    })
  ),
])

const lines = computed(() =>
  props.reasons.map((reason) => {
    if (reason.kind === 'script') return reason.summary
    if (reason.kind === 'seed') return t('recall.reasons.seed', { rank: reason.rank })
    if (reason.kind === 'feature') {
      if (reason.feature === 'semantic') return t('recall.reasons.semantic')
      let match = t('recall.reasons.lexical')
      if (reason.evidence) {
        const { kind, entity } = reason.evidence
        const knownKind = LexicalEvidenceSchema.safeParse(kind)
        match = t('recall.reasons.lexicalEvidence', {
          kind: knownKind.success ? t(`infoBase.list.evidence.${knownKind.data}`) : kind || match,
          entity: props.labels.get(entity) ?? entity,
        })
      }
      return reason.excerpt
        ? t('recall.reasons.lexicalExcerpt', { match, excerpt: reason.excerpt })
        : match
    }
    if (reason.kind === 'propagation') {
      return t('recall.reasons.propagation', {
        seed: props.labels.get(reason.seed) ?? reason.seed,
        relations: reason.relations
          .map((relation) => props.labels.get(relation) ?? relation)
          .join(' → '),
      })
    }
    return t('recall.reasons.structure', {
      from: props.labels.get(reason.from) ?? reason.from,
      relation: props.labels.get(reason.relation) ?? reason.relation,
    })
  })
)
</script>

<template>
  <span v-if="lines.length" class="recall-reasons">
    <span v-for="(line, index) in lines" :key="index">{{ line }}</span>
    <span v-for="count in matchCounts" :key="count">{{ count }}</span>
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
