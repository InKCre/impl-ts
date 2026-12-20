<script setup lang="ts">
import type { BlockNodeData } from '@/views/info-base/graph/graph-model'
import { Handle, Position, type NodeProps } from '@vue-flow/core'
import { InkLoading } from '@inkcre/ui-web'
import { useI18n } from 'vue-i18n'
import type { LimitFunction } from 'p-limit'
import BlockPreview from '../BlockPreview.vue'

const props = defineProps<
  NodeProps<BlockNodeData> & { selected?: boolean; focusing?: boolean; limit?: LimitFunction }
>()
const emit = defineEmits<{ focus: [block: number]; inspect: [block: number] }>()
const { t } = useI18n()
const focus = () => emit('focus', props.data.block.id)
</script>

<template>
  <template
    v-for="position in [Position.Top, Position.Right, Position.Bottom, Position.Left]"
    :key="position"
  >
    <Handle
      :id="`target-${position}`"
      type="target"
      :position="position"
      class="block-node__handle"
    />
    <Handle
      :id="`source-${position}`"
      type="source"
      :position="position"
      class="block-node__handle"
    />
  </template>

  <div
    class="block-node"
    :class="{
      'block-node--focal': data.focal,
      'block-node--muted': data.muted,
      'block-node--focusing': focusing,
      'block-node--selected': selected,
    }"
  >
    <div
      class="block-node__content nopan"
      role="button"
      tabindex="0"
      :aria-label="t('infoBase.graph.exploreBlock', { block: data.block.id })"
      @click="focus"
      @keydown.enter.prevent="focus"
      @keydown.space.prevent="focus"
    >
      <BlockPreview
        v-slot="{ loading }"
        :block="data.block"
        :relations="data.relations"
        :limit="limit"
      >
        <InkLoading v-if="loading" />
        <span v-else class="block-node__preview-error">{{
          t('infoBase.graph.previewUnavailable')
        }}</span>
      </BlockPreview>
    </div>
    <footer>
      <span class="block-node__identity">#{{ data.block.id }}</span>
      <button
        type="button"
        class="block-node__inspect nodrag nopan"
        :aria-label="t('infoBase.graph.inspectBlock', { block: data.block.id })"
        @click="emit('inspect', data.block.id)"
      >
        {{ t('infoBase.graph.details') }}
      </button>
    </footer>
  </div>
</template>

<style lang="scss" src="./BlockNode.scss" />
