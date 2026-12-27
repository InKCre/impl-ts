<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { InkButton } from '@inkcre/ui-web'
import {
  LexicalRetrievalManager,
  type LexicalRecallMatch,
  type PeerRef,
  type RecallGroup,
} from '@inkcre/core'
import { useContinuation } from '@/composables/use-continuation'
import { mergeMatches, searchPosition, type SearchPosition } from './recall-pages'
import LoadMore from '@/components/LoadMore.vue'

const props = defineProps<{
  query: string
  peer?: PeerRef
  group: RecallGroup<LexicalRecallMatch>
}>()
defineEmits<{ inspect: [block: number] }>()
const { t } = useI18n()
const evidence = shallowRef<LexicalRecallMatch[]>([])
const pages = useContinuation<Partial<SearchPosition>>()
const total = computed(() => props.group.matchesTotal)

watch(
  [() => props.group, () => props.query, () => props.peer],
  () => {
    evidence.value = props.group.matches
    pages.reset((total.value ?? 0) > evidence.value.length ? { peer: props.peer } : null)
  },
  { immediate: true }
)

function loadMore() {
  return pages.advance(
    ({ cursor, peer }) =>
      LexicalRetrievalManager.retrieveCompactRecall(
        {
          query: props.query,
          evidence_for: props.group.block.id,
          ...(cursor && { cursor }),
        },
        peer
      ),
    (page) => {
      if (!('groups' in page)) throw new Error('Expected grouped evidence')
      evidence.value = mergeMatches(
        evidence.value,
        page.groups.flatMap((group) => group.matches)
      )
      return searchPosition(page)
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
