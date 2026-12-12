<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RelationEdgeData } from '@/views/info-base/graph/graph-model'
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@vue-flow/core'

const props = defineProps<EdgeProps<RelationEdgeData> & { data: RelationEdgeData }>()
const emit = defineEmits<{ focus: [relation: number] }>()
const { t } = useI18n()

const label = computed(() => {
  const content = props.data.relation.content.trim()
  return !content || /^[{[]/.test(content) ? `#${props.data.relation.id}` : content
})

const path = computed(() => {
  const [d, x, y] = getBezierPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    sourcePosition: props.sourcePosition,
    targetX: props.targetX,
    targetY: props.targetY,
    targetPosition: props.targetPosition,
    curvature: 0.16,
  })
  return { d, x, y }
})
</script>

<template>
  <BaseEdge
    :id="id"
    :path="path.d"
    :marker-end="markerEnd"
    :class="{
      'relation-edge': true,
      'relation-edge--focal': data.focal,
      'relation-edge--muted': data.muted,
    }"
  />

  <EdgeLabelRenderer>
    <div
      class="relation-edge__label nodrag nopan"
      :class="{
        'relation-edge__label--focal': data.focal,
        'relation-edge__label--muted': data.muted,
      }"
      :style="{
        position: 'absolute',
        transform: `translate(-50%, -50%) translate(${path.x}px, ${path.y}px)`,
        pointerEvents: 'all',
      }"
    >
      <button
        type="button"
        class="relation-edge__focus"
        :aria-label="t('infoBase.graph.exploreRelation', { relation: data.relation.id })"
        @click="emit('focus', data.relation.id)"
      >
        {{ label }}
      </button>
    </div>
  </EdgeLabelRenderer>
</template>

<style lang="scss" scoped src="./RelationEdge.scss" />
