<script setup lang="ts">
import { getInfoBaseRouter } from '@inkcre/core'
import { relatedTitle, type RelatedGroup } from '../schema'

defineProps<{ groups: RelatedGroup[] }>()
const router = getInfoBaseRouter()
</script>

<template>
  <section v-for="group in groups" :key="group.title" class="github-related">
    <h3>{{ group.title }}</h3>
    <ul v-if="group.blocks.length" role="list">
      <li v-for="block in group.blocks" :key="block.blockId">
        <button
          class="github-related-row"
          type="button"
          @click="router.push({ name: 'solved-content', block: block.blockId })"
        >
          <span>
            <strong>{{ relatedTitle(block) }}</strong>
            <span
              v-if="block.type === 'repository' && block.content.description"
              class="github-related-description"
            >
              {{ block.content.description }}
            </span>
          </span>
          <span class="github-row-arrow" aria-hidden="true">→</span>
        </button>
      </li>
    </ul>
    <p v-else class="github-empty">None collected</p>
  </section>
</template>
