<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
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
  LexicalRetrievalManager,
  SemanticRetrievalManager,
  ResolverCache,
  type Resolver,
  type SemanticRetrievalResult,
  presentRecallGroups,
  type LexicalRecallMatch,
  type RecallGroup,
  type RetrievalItem,
  RetrievalProgramError,
  type RetrievalProgramResult,
} from '@inkcre/core'

import router from '@/router'
import { extensionHostRestoreState } from '@/core'
import BlockInspectorPopup from '@/components/info-base/BlockInspectorPopup/BlockInspectorPopup.vue'
import SolvedContentPopup from '@/components/info-base/SolvedContentPopup/SolvedContentPopup.vue'
import RelationInspectorPopup from '@/components/info-base/RelationInspectorPopup/RelationInspectorPopup.vue'
import InfoBaseViewTabs from '@/components/info-base/InfoBaseViewTabs.vue'
import PreviewRenderer from '@/components/info-base/PreviewRenderer/PreviewRenderer.vue'
import LexicalIndexMaintenance from './LexicalIndexMaintenance.vue'
import RecallReasons from '@/components/recall/RecallReasons.vue'
import {
  recallEntityId,
  recallLabels,
  retrieveGraphRecall,
  type RecallSearchResult,
} from '@/components/recall/retrieve-recall'

const { t } = useI18n()
const route = useRoute()
const infoBaseRouter = getInfoBaseRouter()

const input = ref('')
const mode = ref<string | number>('lexical')
const modeOptions = computed(() =>
  ['lexical', 'semantic', 'hybrid'].map((value) => ({
    value,
    label: t(`infoBase.list.modes.${value}`),
  }))
)
type SemanticMatch = SemanticRetrievalResult['matches'][number]
const semanticMatches = shallowRef<
  {
    match: SemanticMatch
    resolver?: Resolver
    solvedContent?: unknown
  }[]
>([])
const status = ref<'idle' | 'loading' | 'success' | 'error'>('idle')
const matches = shallowRef<RecallGroup<LexicalRecallMatch>[]>([])
const programResult = shallowRef<RetrievalProgramResult | null>(null)
const programLabels = computed(() => recallLabels(programResult.value?.items ?? []))
const error = shallowRef<Error | null>(null)
const delegationUnavailable = computed(() => error.value instanceof CapabilityDelegationUnavailable)
let generation = 0
let pendingRecall: RecallSearchResult | undefined

const currentInfoBaseRoute = computed(() => infoBaseRouter.current.value)
const routeQuery = computed(() => {
  const value = route.query.q
  return typeof value === 'string' ? value.trim() : ''
})
const routeMode = computed(() => {
  const value = route.query.mode
  return value === 'semantic' || value === 'hybrid' ? value : 'lexical'
})

async function retrieve(query: string, restored?: RecallSearchResult): Promise<void> {
  pendingRecall = undefined
  const current = ++generation
  matches.value = []
  programResult.value = null
  semanticMatches.value = []
  error.value = null
  if (!query) {
    status.value = 'idle'
    return
  }
  status.value = 'loading'
  try {
    if (routeMode.value === 'semantic') {
      const result = await SemanticRetrievalManager.retrieve({ query })
      if (current !== generation) return
      semanticMatches.value = result.matches.map((match) => ({ match }))
      status.value = 'success'
      await Promise.all(
        result.matches.map(async (match, index) => {
          if (match.type !== 'block') return
          try {
            const resolver = await ResolverCache.getResolver(match.entity)
            const solvedContent = await resolver.getSolvedContent({ materializeMissing: false })
            if (current !== generation) return
            semanticMatches.value = semanticMatches.value.map((item, position) =>
              position === index ? { match, resolver, solvedContent } : item
            )
          } catch (cause) {
            console.warn('Semantic result preview unavailable', cause)
          }
        })
      )
      return
    }
    const result =
      restored ??
      (routeMode.value === 'hybrid'
        ? await retrieveGraphRecall(query)
        : await LexicalRetrievalManager.retrieveCompactRecall({ query, limit: 20 }))
    if (current !== generation) return
    if ('items' in result) {
      programResult.value = result
      status.value = 'success'
      return
    }
    if (['idle', 'restoring'].includes(extensionHostRestoreState.value)) pendingRecall = result
    const presented = await presentRecallGroups(result)
    if (current !== generation) return
    matches.value = presented
    status.value = 'success'
  } catch (cause) {
    if (current !== generation) return
    error.value = cause instanceof Error ? cause : new Error(String(cause))
    status.value = 'error'
  }
}

watch(
  [routeQuery, routeMode],
  ([query, selected]) => {
    input.value = query
    mode.value = selected
    void retrieve(query)
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  generation++
})

watch(extensionHostRestoreState, (state) => {
  if (!['restored', 'failed'].includes(state) || !routeQuery.value) return
  if (routeMode.value === 'semantic' || pendingRecall)
    void retrieve(routeQuery.value, pendingRecall)
})

function search(): void {
  const query = input.value.trim()
  const selected = mode.value === 'semantic' || mode.value === 'hybrid' ? mode.value : 'lexical'
  if (query === routeQuery.value && selected === routeMode.value) {
    void retrieve(query)
    return
  }
  void router.push({
    name: 'InfoBaseListOverview',
    query: { q: query || undefined, mode: selected === 'lexical' ? undefined : selected },
  })
}

function openProgramItem(item: RetrievalItem): void {
  const id = recallEntityId(item.entity)
  if (id === null) return
  if (item.entity.startsWith('relation:'))
    void infoBaseRouter.push({ name: 'relation', relation: id })
  else inspect(id)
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

function refresh(): void {
  void retrieve(routeQuery.value)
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
        :description="
          error instanceof RetrievalProgramError && error.details.kind === 'limit'
            ? t('recall.limitReached')
            : error?.message
        "
      >
        <template #actions>
          <InkButton :text="t('infoBase.list.retry')" theme="subtle" @click="refresh" />
        </template>
      </InkPlaceholder>
      <InkPlaceholder
        v-else-if="
          status === 'success' &&
          matches.length === 0 &&
          semanticMatches.length === 0 &&
          !programResult?.items?.length
        "
        :title="t('infoBase.list.empty', { query: routeQuery })"
        :description="
          routeMode !== 'semantic' && !programResult
            ? t('infoBase.lexicalIndex.emptyHint')
            : undefined
        "
      />
      <ol v-else-if="programResult?.items?.length" class="info-base-list-view__matches">
        <li v-for="item in programResult.items" :key="item.entity">
          <button
            type="button"
            class="info-base-list-view__match"
            :disabled="recallEntityId(item.entity) === null"
            @click="openProgramItem(item)"
          >
            <strong>{{ item.label || item.entity }}</strong>
            <RecallReasons :reasons="item.reasons" :labels="programLabels" />
          </button>
        </li>
      </ol>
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
            <summary>
              {{
                match.matchesTotal == null
                  ? t('common.details')
                  : t('recall.reasons.matchCount', {
                      total: match.matchesTotal,
                      shown: match.matches.length,
                    })
              }}
            </summary>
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
        <li v-for="item in semanticMatches" :key="`${item.match.type}:${item.match.entity.id}`">
          <button
            type="button"
            class="info-base-list-view__match"
            @click="openSemantic(item.match)"
          >
            <strong>{{ item.match.type }}:{{ item.match.entity.id }}</strong>
            <PreviewRenderer
              v-if="item.resolver"
              :resolver="item.resolver"
              :solved-content="item.solvedContent"
            />
            <span v-else-if="item.match.type === 'relation'" class="info-base-list-view__excerpt">
              #{{ item.match.entity.from_ }} → {{ item.match.entity.content.slice(0, 280) }} → #{{
                item.match.entity.to_
              }}
            </span>
            <span v-else>{{ t('infoBase.list.noPreview') }}</span>
            <span class="info-base-list-view__evidence"
              >{{ t('infoBase.list.score') }} · {{ formatRank(item.match.score) }}</span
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
