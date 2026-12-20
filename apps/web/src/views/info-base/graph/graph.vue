<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { VueFlow, useNodesInitialized, useVueFlow, type NodeDragEvent } from '@vue-flow/core'
import { InkButton, InkDropdown, InkForm, InkLoading, InkPlaceholder } from '@inkcre/ui-web'
import { getInfoBaseRouter, type InfoBaseRoute } from '@inkcre/core'

import WebReaderNotices from '@/components/info-base/WebReaderNotices.vue'
import BlockNodeComponent from '@/components/info-base/BlockNode/BlockNode.vue'
import RelationEdgeComponent from '@/components/info-base/RelationEdge/RelationEdge.vue'
import BlockInspectorPopup from '@/components/info-base/BlockInspectorPopup/BlockInspectorPopup.vue'
import RelationInspectorPopup from '@/components/info-base/RelationInspectorPopup/RelationInspectorPopup.vue'
import SolvedContentPopup from '@/components/info-base/SolvedContentPopup/SolvedContentPopup.vue'
import { openRecallSearch } from '@/components/recall/recall-search'
import type { BlockNode, RelationEdge } from './graph-model'
import {
  layoutForce,
  layoutHierarchical,
  layoutNewNodes,
  layoutRadial,
  resolveNodeOverlaps,
  type LayoutAlgorithm,
  type LayoutContext,
} from './graph-layouts'
import { useGraphScene } from './useGraphScene'

const { t } = useI18n()
const container = ref<HTMLElement | null>(null)
const layoutRequest = ref(0)
const newNodeIds = new Set<string>()
// Keep Vue Flow's transient dimensions out of scene snapshots. Only persist user moves.
const dragStartPositions = new Map<string, BlockNode['position']>()
let autoFit = true
let replaceLayout = false
let focusAfterLayout: number | null = null
let realizedAlgorithm: LayoutAlgorithm | undefined
let realization = 0

const scene = useGraphScene({
  layoutAndRoute: () => {
    autoFit = true
    replaceLayout = true
    newNodeIds.clear()
    focusAfterLayout = null
    layoutRequest.value++
  },
  layoutMergedAndRoute: (newBlockIds: number[], focusBlock: number | null) => {
    for (const id of newBlockIds) newNodeIds.add(String(id))
    focusAfterLayout = focusBlock
    layoutRequest.value++
  },
})
const {
  nodes,
  edges,
  status,
  delegationUnavailable,
  scale,
  direction,
  expansionMode,
  layoutAlgorithm,
  selectedBlock,
  positionCache,
  currentRoute,
  sceneKey,
  focalBlock,
  focalRelation,
  sceneDescription,
  applyPresentation,
  loadScene,
  focusBlock,
  focusRelation,
} = scene

const missingReaders = computed(() =>
  nodes.value.flatMap(({ data }) =>
    data.previewStatus === 'missing-reader' ? [data.block.resolver] : []
  )
)

const scaleOptions = computed(() => [
  { value: 'compact', label: t('infoBase.graph.scale.compact') },
  { value: 'standard', label: t('infoBase.graph.scale.standard') },
  { value: 'broad', label: t('infoBase.graph.scale.broad') },
])
const directionOptions = computed(() => [
  { value: 'both', label: t('infoBase.graph.direction.both') },
  { value: 'in', label: t('infoBase.graph.direction.in') },
  { value: 'out', label: t('infoBase.graph.direction.out') },
])
const expansionModeOptions = computed(() => [
  { value: 'smooth', label: t('infoBase.graph.expansion.smooth') },
  { value: 'incremental', label: t('infoBase.graph.expansion.incremental') },
])
const layoutAlgorithmOptions = computed(() => [
  { value: 'radial', label: t('infoBase.graph.layout.radial') },
  { value: 'force', label: t('infoBase.graph.layout.force') },
  { value: 'hierarchical', label: t('infoBase.graph.layout.hierarchical') },
])

const {
  fitView,
  zoomIn,
  zoomOut,
  getNodes,
  onMoveStart,
  setViewport,
  getViewport,
  viewportHelper,
  dimensions: canvas,
} = useVueFlow()
const nodesInitialized = useNodesInitialized()
// Fit asynchronous previews until the user takes control of the viewport.
function stopAutoFit(): void {
  autoFit = false
  focusAfterLayout = null
}
onMoveStart(stopAutoFit)

function zoom(step: typeof zoomIn): void {
  stopAutoFit()
  void step()
}

function layoutMeasuredNodes(context: LayoutContext, focalId: string | null): BlockNode[] {
  if (layoutAlgorithm.value === 'radial') {
    return layoutRadial(context, focalId)
  }
  if (layoutAlgorithm.value === 'force') {
    return layoutForce(context)
  }
  return layoutHierarchical(context)
}

function routeEdges(): void {
  const centers = new Map(
    getNodes.value.map((node) => [
      node.id,
      {
        ...node.dimensions,
        x: node.position.x + node.dimensions.width / 2,
        y: node.position.y + node.dimensions.height / 2,
      },
    ])
  )
  edges.value = edges.value.map((edge) => {
    const source = centers.get(edge.source)
    const target = centers.get(edge.target)
    if (!source || !target) return edge
    const dx = target.x - source.x
    const dy = target.y - source.y
    const horizontalSpace = Math.abs(dx) - (source.width + target.width) / 2
    const verticalSpace = Math.abs(dy) - (source.height + target.height) / 2
    const [from, to] =
      horizontalSpace > verticalSpace
        ? dx > 0
          ? ['right', 'left']
          : ['left', 'right']
        : dy > 0
          ? ['bottom', 'top']
          : ['top', 'bottom']
    return { ...edge, sourceHandle: `source-${from}`, targetHandle: `target-${to}` }
  })
}

function focusCameraOnNode(blockId: number): void {
  const node = getNodes.value.find((n) => n.id === String(blockId))
  if (!node) return
  const centerX = node.position.x + node.dimensions.width / 2
  const centerY = node.position.y + node.dimensions.height / 2
  const rect = container.value?.querySelector('.vue-flow')?.getBoundingClientRect()
  const currentZoom = getViewport()?.zoom ?? 1
  void setViewport(
    {
      x: (rect?.width ?? 800) / 2 - centerX * currentZoom,
      y: (rect?.height ?? 600) / 2 - centerY * currentZoom,
      zoom: currentZoom,
    },
    {
      duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400,
    }
  )
}

function fitCamera(): void {
  const narrow = (container.value?.clientWidth ?? 0) < 640
  const focalId =
    focalBlock.value ??
    (scene.sceneAddress.value?.type === 'path' ? scene.sceneAddress.value.from : null)
  const visibleNodes =
    narrow && focalId !== null ? [String(focalId)] : nodes.value.map((node) => node.id)
  void fitView({
    nodes: visibleNodes,
    minZoom: 0.05,
    maxZoom: 1,
    padding: 0.3,
    duration: 0,
  })
}

async function realizeScene(): Promise<void> {
  if (
    status.value !== 'ready' ||
    !nodesInitialized.value ||
    !viewportHelper.value.viewportInitialized
  )
    return
  const dimensions = new Map(getNodes.value.map((node) => [node.id, node.dimensions]))
  if (nodes.value.some((node) => !dimensions.has(node.id))) return

  const pinned = new Map(positionCache)
  for (const node of getNodes.value) {
    if (dragStartPositions.has(node.id)) pinned.set(node.id, node.position)
  }
  const context = { nodes: nodes.value, edges: edges.value, dimensions, pinned }
  const focalId = focalBlock.value === null ? null : String(focalBlock.value)
  const laidOut =
    replaceLayout || realizedAlgorithm !== layoutAlgorithm.value
      ? layoutMeasuredNodes(context, focalId)
      : newNodeIds.size > 0
        ? (layoutNewNodes(context, newNodeIds) ?? layoutMeasuredNodes(context, focalId))
        : resolveNodeOverlaps(context, focalId)
  replaceLayout = false
  realizedAlgorithm = layoutAlgorithm.value
  newNodeIds.clear()
  if (laidOut.some((node, index) => node !== nodes.value[index])) nodes.value = laidOut

  const revision = ++realization
  const epoch = scene.epoch.value
  const request = layoutRequest.value
  await nextTick()
  if (revision !== realization || epoch !== scene.epoch.value || request !== layoutRequest.value)
    return
  routeEdges()
  if (focusAfterLayout !== null) {
    const block = focusAfterLayout
    focusAfterLayout = null
    autoFit = false
    focusCameraOnNode(block)
  } else if (autoFit) {
    fitCamera()
  }
}

function refocus(): void {
  autoFit = true
  fitCamera()
}

function onNodeDragStart(event: NodeDragEvent): void {
  for (const node of event.nodes) dragStartPositions.set(node.id, { ...node.position })
}

function onNodeDrag(_event: NodeDragEvent): void {
  stopAutoFit()
  routeEdges()
}

function onNodeDragStop(event: NodeDragEvent): void {
  let moved = false
  for (const node of event.nodes) {
    const start = dragStartPositions.get(node.id)
    if (start && (start.x !== node.position.x || start.y !== node.position.y)) {
      positionCache.set(node.id, { ...node.position })
      moved = true
    }
    dragStartPositions.delete(node.id)
  }
  if (moved) layoutRequest.value++
}

watch(
  [sceneKey, scale],
  () => {
    if (expansionMode.value === 'incremental' && status.value === 'ready') return
    void loadScene()
  },
  { immediate: true }
)
watch(direction, applyPresentation)
watch(
  [
    nodesInitialized,
    () => viewportHelper.value.viewportInitialized,
    () => canvas.value.width,
    () => canvas.value.height,
    () =>
      getNodes.value
        .map((node) => `${node.id}:${node.dimensions.width}:${node.dimensions.height}`)
        .join(','),
    layoutAlgorithm,
    layoutRequest,
  ],
  () => {
    void realizeScene()
  },
  { flush: 'post' }
)

function inspectBlock(block: number): void {
  selectedBlock.value = block
  void infoBaseRouter.push({ name: 'block', block })
}
function inspectRelation(relation: number): void {
  selectedBlock.value = null
  void infoBaseRouter.push({ name: 'relation', relation })
}

const infoBaseRouter = getInfoBaseRouter()

function onRuminated(): void {
  void loadScene()
}

function isRoute(route: InfoBaseRoute | null, name: InfoBaseRoute['name']): boolean {
  return route?.name === name
}

const isSidePanelOpen = computed(() => {
  return currentRoute.value?.name === 'block' || currentRoute.value?.name === 'relation'
})

function closeSidePanel(): void {
  selectedBlock.value = null
  void infoBaseRouter.back()
}
</script>

<template>
  <main ref="container" class="graph-view">
    <header class="graph-view__toolbar">
      <div class="graph-view__context">
        <h1>{{ sceneDescription }}</h1>
        <p v-if="status === 'ready'">
          {{ t('infoBase.graph.stats', { blocks: nodes.length, relations: edges.length }) }}
        </p>
      </div>
      <div class="graph-view__actions">
        <div v-if="nodes.length" class="graph-view__viewport-controls">
          <InkButton
            icon="i-mdi-plus"
            aria-label="Zoom in"
            type="square"
            theme="subtle"
            @click="zoom(zoomIn)"
          />
          <InkButton
            icon="i-mdi-minus"
            aria-label="Zoom out"
            type="square"
            theme="subtle"
            @click="zoom(zoomOut)"
          />
          <InkButton
            icon="i-mdi-crosshairs-gps"
            aria-label="Focus current"
            type="square"
            theme="subtle"
            @click="refocus"
          />
        </div>
        <InkButton
          v-if="focalRelation !== null"
          :text="t('infoBase.graph.relationDetails')"
          theme="subtle"
          :aria-label="t('infoBase.graph.inspectRelation', { relation: focalRelation })"
          @click="inspectRelation(focalRelation)"
        />
        <details v-if="focalBlock !== null" class="graph-view__options">
          <summary class="graph-view__options-summary">
            {{ t('infoBase.graph.viewOptions') }}
          </summary>
          <InkForm layout="col">
            <InkDropdown
              v-model="scale"
              :label="t('infoBase.graph.neighborhoodSize')"
              :options="scaleOptions"
            />
            <InkDropdown
              v-model="direction"
              :label="t('infoBase.graph.emphasizeRelations')"
              :options="directionOptions"
            />
            <InkDropdown
              v-model="expansionMode"
              :label="t('infoBase.graph.expansionMode')"
              :options="expansionModeOptions"
            />
            <InkDropdown
              v-model="layoutAlgorithm"
              :label="t('infoBase.graph.layoutAlgorithm')"
              :options="layoutAlgorithmOptions"
            />
          </InkForm>
        </details>
      </div>
    </header>
    <WebReaderNotices v-if="currentRoute?.name !== 'solved-content'" :resolvers="missingReaders" />

    <div v-if="status === 'loading' && nodes.length === 0" class="graph-view__state" role="status">
      <InkLoading />
      <p>{{ t('infoBase.graph.loading') }}</p>
    </div>
    <InkPlaceholder
      v-else-if="status !== 'ready' && nodes.length === 0"
      class="graph-view__placeholder"
      :state="status === 'error' ? 'error' : 'empty'"
      :title="
        status === 'empty'
          ? t('infoBase.graph.emptyTitle')
          : status === 'missing'
            ? t('infoBase.graph.missingTitle')
            : status === 'not-found'
              ? t('infoBase.graph.notFoundTitle')
              : status === 'limit'
                ? t('infoBase.graph.limitTitle')
                : t('infoBase.graph.errorTitle')
      "
      :description="
        status === 'empty' || status === 'missing'
          ? t('infoBase.graph.emptyHint')
          : status === 'limit'
            ? t('infoBase.graph.limitHint')
            : status === 'not-found'
              ? t('infoBase.graph.notFoundHint')
              : delegationUnavailable
                ? t('infoBase.graph.delegationUnavailableHint')
                : t('infoBase.graph.genericHint')
      "
    >
      <template #actions>
        <InkButton
          v-if="status === 'error'"
          :text="t('infoBase.graph.retry')"
          theme="primary"
          @click="loadScene()"
        />
        <InkButton
          v-else
          :text="t('infoBase.graph.searchInformation')"
          theme="subtle"
          @click="openRecallSearch"
        />
      </template>
    </InkPlaceholder>

    <VueFlow
      v-else
      :nodes="nodes"
      v-model:edges="edges"
      class="graph-view__flow"
      :min-zoom="0.05"
      :max-zoom="2.4"
      :nodes-draggable="true"
      :node-drag-threshold="0"
      :pan-on-drag="[0, 1, 2]"
      @nodeDragStart="onNodeDragStart"
      @nodeDrag="onNodeDrag"
      @nodeDragStop="onNodeDragStop"
    >
      <template #node-block="nodeProps">
        <BlockNodeComponent
          v-bind="nodeProps"
          :selected="nodeProps.data.block.id === selectedBlock"
          @focus="focusBlock"
          @inspect="inspectBlock"
        />
      </template>
      <template #edge-relation="edgeProps">
        <RelationEdgeComponent v-bind="edgeProps" @focus="focusRelation" />
      </template>
    </VueFlow>

    <div v-if="isSidePanelOpen" class="graph-view__scrim" @click="closeSidePanel" />

    <BlockInspectorPopup
      v-if="isRoute(currentRoute, 'block') && currentRoute?.name === 'block'"
      :block="currentRoute.block"
      @ruminated="onRuminated"
    />
    <RelationInspectorPopup
      v-else-if="isRoute(currentRoute, 'relation') && currentRoute?.name === 'relation'"
      :relation="currentRoute.relation"
    />
    <SolvedContentPopup
      v-else-if="isRoute(currentRoute, 'solved-content') && currentRoute?.name === 'solved-content'"
      :block="currentRoute.block"
    />
  </main>
</template>

<style scoped lang="scss" src="./graph.scss" />
