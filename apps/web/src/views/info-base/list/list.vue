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
import { useContinuation } from '@/composables/use-continuation'
import LoadMore from '@/components/LoadMore.vue'
import RecallEvidence from '@/components/recall/RecallEvidence.vue'
import { extensionHostRestoreState } from '@/core'
import BlockInspectorPopup from '@/components/info-base/BlockInspectorPopup/BlockInspectorPopup.vue'
import SolvedContentPopup from '@/components/info-base/SolvedContentPopup/SolvedContentPopup.vue'
import RelationInspectorPopup from '@/components/info-base/RelationInspectorPopup/RelationInspectorPopup.vue'
import InfoBaseViewTabs from '@/components/info-base/InfoBaseViewTabs.vue'
import PreviewRenderer from '@/components/info-base/PreviewRenderer/PreviewRenderer.vue'
import LexicalIndexMaintenance from './LexicalIndexMaintenance.vue'
import RecallReasons from '@/components/recall/RecallReasons.vue'
import {
  continueRecall,
  partialFeature,
  recallPosition,
  recallEntityId,
  type RecallPosition,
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
type Position = RecallPosition | { kind: 'semantic'; cursor: string }
const pages = useContinuation<Position>()
const nextStartsNewGroup = computed(
  () => pages.state.next?.kind === 'graph' && pages.state.next.neighbor === 0
)
const unavailableFeature = computed(() => partialFeature(programResult.value))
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

async function readPage(query: string, position?: Position, restored?: RecallSearchResult) {
  if (position?.kind === 'semantic' || (!position && routeMode.value === 'semantic')) {
    const result = await SemanticRetrievalManager.retrieve({
      query,
      ...(position && { cursor: position.cursor }),
    })
    return { kind: 'semantic' as const, result }
  }
  const result =
    restored ??
    (position
      ? await continueRecall(query, position)
      : routeMode.value === 'hybrid'
        ? await retrieveGraphRecall(query)
        : await LexicalRetrievalManager.retrieveCompactRecall({ query }))
  if ('items' in result) return { kind: 'program' as const, result }
  return { kind: 'lexical' as const, result, groups: await presentRecallGroups(result) }
}

async function preview(match: SemanticMatch, current: number) {
  if (match.type !== 'block') return
  try {
    const resolver = await ResolverCache.getResolver(match.entity)
    const solvedContent = await resolver.getSolvedContent({ materializeMissing: false })
    if (current !== generation) return
    semanticMatches.value = semanticMatches.value.map((item) =>
      item.match === match ? { match, resolver, solvedContent } : item
    )
  } catch (cause) {
    console.warn('Semantic result preview unavailable', cause)
  }
}

function appendPage(page: Awaited<ReturnType<typeof readPage>>): Position | null {
  if (page.kind === 'semantic') {
    const { matches: rows, next_cursor } = page.result
    const keys = new Set(
      semanticMatches.value.map(({ match }) => match.type + ':' + match.entity.id)
    )
    const appended = rows.filter((match) => !keys.has(match.type + ':' + match.entity.id))
    semanticMatches.value = [...semanticMatches.value, ...appended.map((match) => ({ match }))]
    for (const match of appended) void preview(match, generation)
    return next_cursor ? { kind: 'semantic', cursor: next_cursor } : null
  }
  if (page.kind === 'program') {
    const current = programResult.value
    const items = new Map((current?.items ?? []).map((item) => [item.entity, item]))
    for (const item of page.result.items ?? []) {
      const previous = items.get(item.entity)
      if (!previous) items.set(item.entity, item)
      else items.set(item.entity, { ...previous, reasons: [...previous.reasons, ...item.reasons] })
    }
    programResult.value = { ...page.result, items: [...items.values()] }
  } else {
    const current = new Map(matches.value.map((group) => [group.block.id, group]))
    for (const group of page.groups) {
      const previous = current.get(group.block.id)
      if (!previous) current.set(group.block.id, group)
      else {
        const distinct = new Map(
          [...previous.matches, ...group.matches].map((row) => [row.block.id, row])
        )
        current.set(group.block.id, { ...previous, matches: [...distinct.values()] })
      }
    }
    matches.value = [...current.values()]
    if (['idle', 'restoring'].includes(extensionHostRestoreState.value)) {
      const base = pendingRecall
      const result = page.result
      if (base && 'groups' in base && 'groups' in result)
        pendingRecall = { ...result, groups: [...base.groups, ...result.groups] }
      else if (base && 'matches' in base && 'matches' in result)
        pendingRecall = { ...result, matches: [...base.matches, ...result.matches] }
      else pendingRecall = result
    }
  }
  return recallPosition(page.result)
}

function loadMore() {
  return pages.advance((position) => readPage(routeQuery.value, position), appendPage)
}

async function retrieve(query: string, restored?: RecallSearchResult): Promise<void> {
  pendingRecall = undefined
  const current = ++generation
  pages.reset()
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
    const page = await readPage(query, undefined, restored)
    if (current !== generation) return
    pages.reset(appendPage(page))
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
  if (routeMode.value === 'semantic') {
    for (const { match, resolver } of semanticMatches.value)
      if (!resolver) void preview(match, generation)
  } else if (pendingRecall) void retrieve(routeQuery.value, pendingRecall)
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
      <p v-if="unavailableFeature" role="status">{{ t(`recall.partial.${unavailableFeature}`) }}</p>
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
        :title="
          nextStartsNewGroup
            ? t('recall.emptyGroup')
            : t('infoBase.list.empty', { query: routeQuery })
        "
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
          <RecallEvidence :group="match" :query="routeQuery" @inspect="inspect" />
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
      <LoadMore
        :state="pages.state"
        :label="nextStartsNewGroup ? t('recall.nextSeeds') : undefined"
        @load="loadMore"
      />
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
