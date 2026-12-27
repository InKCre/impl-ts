<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { InkButton } from '@inkcre/ui-web'
import { LexicalRetrievalManager, type LexicalRecallMatch, type RecallGroup } from '@inkcre/core'
import { useContinuation } from '@/composables/use-continuation'
import LoadMore from '@/components/LoadMore.vue'

const props = defineProps<{ query: string; group: RecallGroup<LexicalRecallMatch> }>()
defineEmits<{ inspect: [block: number] }>()
const { t } = useI18n()
const evidence = shallowRef<LexicalRecallMatch[]>([])
const pages = useContinuation<{ cursor?: string }>()
const total = computed(() => props.group.matchesTotal)

watch(
  [() => props.group, () => props.query],
  () => {
    evidence.value = props.group.matches
    pages.reset((total.value ?? 0) > evidence.value.length ? {} : null)
  },
  { immediate: true }
)

function loadMore() {
  return pages.advance(
    (position) =>
      LexicalRetrievalManager.retrieveCompactRecall({
        query: props.query,
        evidence_for: props.group.block.id,
        ...position,
      }),
    (page) => {
      if (!('groups' in page)) throw new Error('Expected grouped evidence')
      const matches = new Map(evidence.value.map((row) => [row.block.id, row]))
      for (const group of page.groups)
        for (const match of group.matches) matches.set(match.block.id, match)
      evidence.value = [...matches.values()]
      return page.next_cursor ? { cursor: page.next_cursor } : null
    }
  )
}
</script>

<template>
  <details class="info-base-list-view__match-details">
    <summary>
      {{
        total == null
          ? t('common.details')
          : t('recall.reasons.matchCount', {
              total,
              shown: evidence.length,
            })
      }}
    </summary>
    <div v-for="row in evidence" :key="row.block.id">
      <InkButton theme="subtle" size="sm" @click="$emit('inspect', row.block.id)">
        #{{ row.block.id }} · {{ t(`infoBase.list.evidence.${row.evidence}`) }}
      </InkButton>
      <p>{{ row.excerpt }}</p>
      <code>{{ row.block.resolver }}</code>
      <span> · {{ Number(row.rank.toFixed(3)) }}</span>
    </div>
    <LoadMore :state="pages.state" :label="t('recall.moreEvidence')" @load="loadMore" />
  </details>
</template>

<style lang="scss" scoped>
details {
  @include apply-font(body-sm);
  color: sys-var(color, text, subtle);
  margin-top: sys-var(space, sm);
  summary {
    cursor: pointer;
  }
  p {
    margin: sys-var(space, sm) 0;
  }
}
</style>
