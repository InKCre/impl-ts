<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import {
  InkButton,
  InkDropdown,
  InkForm,
  InkInput,
  InkPlaceholder,
  InkSkeleton,
} from '@inkcre/ui-web'
import {
  CapabilityDelegationUnavailable,
  getInfoBaseRouter,
  Resolver,
  SemanticRetrievalManager,
  type SemanticRetrievalResult,
  presentRecallGroups,
  type LexicalRecallMatch,
  type RecallGroup,
} from '@inkcre/core'

import router from '@/router'
import { useLexicalRecall } from '@/queries/recall'
import BlockInspectorPopup from '@/components/info-base/BlockInspectorPopup/BlockInspectorPopup.vue'
import SolvedContentPopup from '@/components/info-base/SolvedContentPopup/SolvedContentPopup.vue'
import RelationInspectorPopup from '@/components/info-base/RelationInspectorPopup/RelationInspectorPopup.vue'
import InfoBaseViewTabs from '@/components/info-base/InfoBaseViewTabs.vue'
import BlockPreview from '@/components/info-base/BlockPreview.vue'
import LexicalIndexMaintenance from './LexicalIndexMaintenance.vue'

const { t } = useI18n()
const route = useRoute()
const infoBaseRouter = getInfoBaseRouter()

const input = ref('')
const mode = ref<string | number>('lexical')
const modeOptions = computed(() =>
  ['lexical', 'semantic'].map((value) => ({
    value,
    label: t(`infoBase.list.modes.${value}`),
  }))
)
type SemanticMatch = SemanticRetrievalResult['matches'][number]
const currentInfoBaseRoute = computed(() => infoBaseRouter.current.value)
const routeQuery = computed(() => {
  const value = route.query.q
  return typeof value === 'string' ? value.trim() : ''
})
const routeMode = computed(() => (route.query.mode === 'semantic' ? 'semantic' : 'lexical'))

const lexical = useLexicalRecall(
  () => (routeMode.value === 'lexical' ? routeQuery.value : ''),
  (result) => {
    // Peer-selected groups keep their owners. Only the displayed targets need readers.
    if ('groups' in result)
      for (const { block } of result.groups) Resolver.findClass(block.resolver)
    return presentRecallGroups(result)
  }
)
const semanticQuery = computed(() => (routeMode.value === 'semantic' ? routeQuery.value : ''))
const semantic = useQuery({
  queryKey: ['recall', 'semantic', semanticQuery],
  enabled: () => !!semanticQuery.value,
  queryFn: () => SemanticRetrievalManager.retrieve({ query: semanticQuery.value }),
  shallow: true,
  gcTime: 0,
})
const matches = computed(() =>
  lexical.state.value.status === 'success' ? lexical.state.value.items : []
)
const semanticMatches = computed(() => semantic.data.value?.matches ?? [])
const status = computed(() => {
  if (!routeQuery.value) return 'idle'
  if (routeMode.value === 'lexical') return lexical.state.value.status
  return semantic.isFetching.value || semantic.isPending.value ? 'loading' : semantic.status.value
})
const error = computed(() =>
  routeMode.value === 'semantic'
    ? semantic.error.value
    : lexical.state.value.status === 'error'
      ? lexical.state.value.error
      : null
)
const delegationUnavailable = computed(() => error.value instanceof CapabilityDelegationUnavailable)

watch(
  [routeQuery, routeMode],
  ([query, selected]) => {
    input.value = query
    mode.value = selected
  },
  { immediate: true }
)

function refresh(): void {
  if (routeQuery.value) void (routeMode.value === 'semantic' ? semantic : lexical).refetch()
}

function search(): void {
  const query = input.value.trim()
  const selected = mode.value === 'semantic' ? 'semantic' : 'lexical'
  if (query === routeQuery.value && selected === routeMode.value) {
    refresh()
    return
  }
  void router.push({
    name: 'InfoBaseListOverview',
    query: { q: query || undefined, mode: selected === 'semantic' ? selected : undefined },
  })
}

function openSemantic(match: SemanticMatch): void {
  if (match.type === 'relation')
    void infoBaseRouter.push({ name: 'relation', relation: match.entity.id })
  else void infoBaseRouter.push({ name: 'block', block: match.entity.id })
}

function inspect(block: number): void {
  void infoBaseRouter.push({ name: 'block', block })
}

function openResult(group: RecallGroup<LexicalRecallMatch>): void {
  void infoBaseRouter.push({
    name: group.readable ? 'solved-content' : 'block',
    block: group.block.id,
  })
}

function formatRank(rank: number): string {
  return rank.toFixed(3).replace(/\.?0+$/, '')
}
</script>

<template>
  <main class="info-base-list-view">
    <div
      v-if="route.params.block || route.params.relation"
      class="info-base-list-view__view-switch"
    >
      <InfoBaseViewTabs />
    </div>
    <header class="info-base-list-view__hero">
      <h1>{{ t('infoBase.list.title') }}</h1>
      <InkForm @submit="search">
        <InkInput
          v-model="input"
          native-type="search"
          :label="t('infoBase.list.searchLabel')"
          :placeholder="t('infoBase.list.searchPlaceholder')"
          autocomplete="off"
        />
        <InkDropdown v-model="mode" :label="t('infoBase.list.mode')" :options="modeOptions" />
        <InkButton
          :text="t('infoBase.list.search')"
          theme="primary"
          native-type="submit"
          :is-loading="status === 'loading'"
          :disabled="status === 'loading'"
        />
      </InkForm>
      <LexicalIndexMaintenance />
    </header>

    <section class="info-base-list-view__results" aria-live="polite">
      <div
        v-if="status === 'loading'"
        class="info-base-list-view__skeletons"
        :aria-label="t('common.loading')"
      >
        <div
          v-for="index in 3"
          :key="index"
          class="info-base-list-view__skeleton"
          aria-hidden="true"
        >
          <InkSkeleton style="width: 40%" /><InkSkeleton style="width: 80%" />
        </div>
      </div>
      <InkPlaceholder
        v-else-if="status === 'error'"
        state="error"
        :title="t(delegationUnavailable ? 'infoBase.list.unavailable' : 'infoBase.list.error')"
        :description="error?.message"
      >
        <template #actions>
          <InkButton :text="t('infoBase.list.retry')" theme="subtle" @click="refresh" />
        </template>
      </InkPlaceholder>
      <InkPlaceholder
        v-else-if="status === 'success' && matches.length === 0 && semanticMatches.length === 0"
        :title="t('infoBase.list.empty', { query: routeQuery })"
        :description="routeMode === 'lexical' ? t('infoBase.lexicalIndex.emptyHint') : undefined"
      />
      <ol v-else-if="matches.length" class="info-base-list-view__matches">
        <li v-for="match in matches" :key="match.block.id">
          <button type="button" class="info-base-list-view__match" @click="openResult(match)">
            <span class="info-base-list-view__match-heading">
              <strong>{{ match.label }}</strong>
            </span>
            <span v-if="match.description" class="info-base-list-view__evidence">{{
              match.description
            }}</span>
            <span class="info-base-list-view__excerpt">{{ match.excerpt }}</span>
            <span class="info-base-list-view__evidence">
              <span>{{ t(`infoBase.list.evidence.${match.matches[0]!.evidence}`) }}</span>
            </span>
          </button>
          <details class="info-base-list-view__match-details">
            <summary>{{ t('common.details') }}</summary>
            <div v-for="evidence in match.matches" :key="evidence.block.id">
              <InkButton theme="subtle" size="sm" @click="inspect(evidence.block.id)">
                #{{ evidence.block.id }} · {{ t(`infoBase.list.evidence.${evidence.evidence}`) }}
              </InkButton>
              <p>{{ evidence.excerpt }}</p>
              <code>{{ evidence.block.resolver }}</code>
              <span> · {{ formatRank(evidence.rank) }}</span>
            </div>
          </details>
        </li>
      </ol>
      <ol v-else-if="semanticMatches.length" class="info-base-list-view__matches">
        <li v-for="match in semanticMatches" :key="`${match.type}:${match.entity.id}`">
          <button type="button" class="info-base-list-view__match" @click="openSemantic(match)">
            <strong>{{ match.type }}:{{ match.entity.id }}</strong>
            <BlockPreview v-if="match.type === 'block'" v-slot="{ loading }" :block="match.entity">
              <span>{{ t(loading ? 'common.loading' : 'infoBase.list.noPreview') }}</span>
            </BlockPreview>
            <span v-else class="info-base-list-view__excerpt">
              #{{ match.entity.from_ }} → {{ match.entity.content.slice(0, 280) }} → #{{
                match.entity.to_
              }}
            </span>
            <span class="info-base-list-view__evidence"
              >{{ t('infoBase.list.score') }} · {{ formatRank(match.score) }}</span
            >
          </button>
        </li>
      </ol>
    </section>

    <BlockInspectorPopup
      v-if="currentInfoBaseRoute?.name === 'block'"
      :block="currentInfoBaseRoute.block"
    />
    <SolvedContentPopup
      v-else-if="currentInfoBaseRoute?.name === 'solved-content'"
      :block="currentInfoBaseRoute.block"
    />
    <RelationInspectorPopup
      v-else-if="currentInfoBaseRoute?.name === 'relation'"
      :relation="currentInfoBaseRoute.relation"
    />
  </main>
</template>

<style lang="scss" scoped src="./list.scss" />
