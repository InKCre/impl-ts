<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { VueFlow, useNodesInitialized, useVueFlow, type NodeDragEvent } from '@vue-flow/core'
import { InkButton, InkDropdown, InkForm, InkLoading, InkPlaceholder } from '@inkcre/ui-web'
import { getInfoBaseRouter } from '@inkcre/core'

import BlockNodeComponent from '@/components/info-base/BlockNode/BlockNode.vue'
import RelationEdgeComponent from '@/components/info-base/RelationEdge/RelationEdge.vue'
import BlockInspectorPopup from '@/components/info-base/BlockInspectorPopup/BlockInspectorPopup.vue'
import RelationInspectorPopup from '@/components/info-base/RelationInspectorPopup/RelationInspectorPopup.vue'
import SolvedContentPopup from '@/components/info-base/SolvedContentPopup/SolvedContentPopup.vue'
import { openRecallSearch } from '@/components/recall/recall-search'
import {
  layoutForce,
  layoutHierarchical,
  layoutNewNodes,
  layoutRadial,
  type MeasuredNode,
} from './graph-layouts'
import { useGraphScene, graphChoices, sceneMessages } from './useGraphScene'

const { t } = useI18n()
const container = ref<HTMLElement | null>(null)

const {
  nodes,
  edges,
  status,
  focusing,
  scale,
  direction,
  expansionMode,
  layoutAlgorithm,
  pendingCamera,
  skipLayout,
  selectedBlock,
  positionCache,
  draggedNodes,
  currentRoute,
  sceneKey,
  focalBlock,
  focalRelation,
  sceneDescription,
  applyPresentation,
  loadScene,
  focus,
  epoch,
  sceneAddress,
} = useGraphScene((merge) => {
  const added = merge && layoutNewNodes(layoutContext(), merge.ids)
  if (added) nodes.value = added
  else layoutMeasuredNodes()
  updateNodeInternals(nodes.value.map((node) => node.id))
  void nextTick(() => {
    routeEdges()
    if (merge?.focus != null) focusCameraOnNode(merge.focus)
  })
})

function options(key: keyof typeof graphChoices) {
  return graphChoices[key].map((value) => ({ value, label: t(`infoBase.graph.${key}.${value}`) }))
}

const placeholder = computed(() => {
  const key = status.value
  if (key === 'loading' || key === 'ready') return null
  const [title, hint] = sceneMessages[key]
  return {
    title: t(`infoBase.graph.${title}`),
    description: t(`infoBase.graph.${hint}`),
    state: key === 'error' || key === 'unavailable' ? 'error' : 'empty',
  } as const
})

const {
  fitView,
  zoomIn,
  zoomOut,
  getNodes,
  onMoveStart,
  updateNodeInternals,
  setViewport,
  getViewport,
} = useVueFlow()
const nodesInitialized = useNodesInitialized()
onMoveStart(() => {
  pendingCamera.value = false
})

function layoutContext() {
  return {
    nodes: nodes.value,
    edges: edges.value,
    measured: getNodes.value,
    dragged: draggedNodes,
  }
}

function layoutMeasuredNodes(): void {
  const context = layoutContext()
  if (layoutAlgorithm.value === 'radial') {
    nodes.value = layoutRadial(context, focalBlock.value !== null ? String(focalBlock.value) : null)
  } else if (layoutAlgorithm.value === 'force') {
    nodes.value = layoutForce(context)
  } else {
    nodes.value = layoutHierarchical(context)
  }
}

function center({ position, dimensions }: MeasuredNode) {
  return { x: position.x + dimensions.width / 2, y: position.y + dimensions.height / 2 }
}

function routeEdges(): void {
  const centers = new Map(getNodes.value.map((node) => [node.id, center(node)]))
  edges.value = edges.value.map((edge) => {
    const source = centers.get(edge.source)
    const target = centers.get(edge.target)
    if (!source || !target) return edge
    const dx = target.x - source.x
    const dy = target.y - source.y
    const [from, to] =
      Math.abs(dx) > Math.abs(dy)
        ? dx > 0
          ? ['right', 'left']
          : ['left', 'right']
        : dy > 0
          ? ['bottom', 'top']
          : ['top', 'bottom']
    return { ...edge, sourceHandle: `source-${from}`, targetHandle: `target-${to}` }
  })
}

let realizing = false
let realizationRequested = false

function focusCameraOnNode(blockId: number): void {
  const node = getNodes.value.find((n) => n.id === String(blockId))
  if (!node) return
  const { x, y } = center(node)
  const rect = container.value?.querySelector('.vue-flow')?.getBoundingClientRect()
  const currentZoom = getViewport()?.zoom ?? 1
  void setViewport(
    {
      x: (rect?.width ?? 800) / 2 - x * currentZoom,
      y: (rect?.height ?? 600) / 2 - y * currentZoom,
      zoom: currentZoom,
    },
    {
      duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400,
    }
  )
}

async function realizeScene(): Promise<void> {
  if (realizing) {
    realizationRequested = true
    return
  }
  realizing = true
  const current = epoch.value
  try {
    updateNodeInternals(nodes.value.map((node) => node.id))
    await new Promise((resolve) => setTimeout(resolve, 100))
    if (current !== epoch.value) return
    if (!skipLayout.value) layoutMeasuredNodes()
    routeEdges()
    if (!pendingCamera.value) return
    pendingCamera.value = false
    const narrow = (container.value?.clientWidth ?? 0) < 640
    const address = sceneAddress.value
    const focalId = address?.type === 'path' ? address.from : focalBlock.value
    await fitView({
      nodes: narrow && focalId !== null ? [String(focalId)] : nodes.value.map((node) => node.id),
      minZoom: 0.05,
      maxZoom: 1,
      padding: 0.3,
      duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260,
    })
  } catch (error) {
    console.error('[Graph] realizeScene error:', error)
  } finally {
    realizing = false
    if (realizationRequested) {
      realizationRequested = false
      void realizeScene()
    }
  }
}

function refocus(): void {
  pendingCamera.value = true
  void realizeScene()
}

function onNodeDragStart(event: NodeDragEvent): void {
  pendingCamera.value = false
  draggedNodes.add(event.node.id)
}

function onNodeDragStop(event: NodeDragEvent): void {
  positionCache.set(event.node.id, { ...event.node.position })
  draggedNodes.delete(event.node.id)
  routeEdges()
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
watch(layoutAlgorithm, () => {
  layoutMeasuredNodes()
  void nextTick(() => routeEdges())
})
watch(
  [
    nodesInitialized,
    () =>
      getNodes.value
        .map((node) => `${node.id}:${node.dimensions.width}:${node.dimensions.height}`)
        .join(','),
  ],
  () => {
    if (nodesInitialized.value) void realizeScene()
  }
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
              :options="options('scale')"
            />
            <InkDropdown
              v-model="direction"
              :label="t('infoBase.graph.emphasizeRelations')"
              :options="options('direction')"
            />
            <InkDropdown
              v-model="expansionMode"
              :label="t('infoBase.graph.expansionMode')"
              :options="options('expansion')"
            />
            <InkDropdown
              v-model="layoutAlgorithm"
              :label="t('infoBase.graph.layoutAlgorithm')"
              :options="options('layout')"
            />
          </InkForm>
        </details>
      </div>
    </header>

    <div v-if="status === 'loading' && nodes.length === 0" class="graph-view__state" role="status">
      <InkLoading />
      <p>{{ t('infoBase.graph.loading') }}</p>
    </div>
    <InkPlaceholder
      v-else-if="placeholder && nodes.length === 0"
      class="graph-view__placeholder"
      v-bind="placeholder"
    >
      <template #actions>
        <InkButton
          v-if="placeholder.state === 'error'"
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
      v-model:nodes="nodes"
      v-model:edges="edges"
      class="graph-view__flow"
      :min-zoom="0.05"
      :max-zoom="2.4"
      :nodes-draggable="true"
      :node-drag-threshold="0"
      :pan-on-drag="[0, 1, 2]"
      @nodeDragStart="onNodeDragStart"
      @nodeDrag="routeEdges"
      @nodeDragStop="onNodeDragStop"
    >
      <template #node-block="nodeProps">
        <BlockNodeComponent
          v-bind="nodeProps"
          :selected="nodeProps.data.block.id === selectedBlock"
          :focusing="nodeProps.data.block.id === focusing"
          @focus="focus({ type: 'block', block: $event })"
          @inspect="inspectBlock"
        />
      </template>
      <template #edge-relation="edgeProps">
        <RelationEdgeComponent
          v-bind="edgeProps"
          @focus="focus({ type: 'relation', relation: $event })"
        />
      </template>
      <div class="graph-view__viewport-controls">
        <InkButton
          icon="i-mdi-plus"
          aria-label="Zoom in"
          type="square"
          theme="subtle"
          @click="zoomIn()"
        />
        <InkButton
          icon="i-mdi-minus"
          aria-label="Zoom out"
          type="square"
          theme="subtle"
          @click="zoomOut()"
        />
        <InkButton
          icon="i-mdi-crosshairs-gps"
          aria-label="Focus current"
          type="square"
          theme="subtle"
          @click="refocus"
        />
      </div>
    </VueFlow>

    <div v-if="isSidePanelOpen" class="graph-view__scrim" @click="closeSidePanel" />

    <BlockInspectorPopup
      v-if="currentRoute?.name === 'block'"
      :block="currentRoute.block"
      @ruminated="loadScene()"
    />
    <RelationInspectorPopup
      v-else-if="currentRoute?.name === 'relation'"
      :relation="currentRoute.relation"
    />
    <SolvedContentPopup
      v-else-if="currentRoute?.name === 'solved-content'"
      :block="currentRoute.block"
    />
  </main>
</template>

<style scoped lang="scss" src="./graph.scss" />
