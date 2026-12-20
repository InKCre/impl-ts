<script setup lang="ts">
import { computed } from 'vue'
import type { SolvedContentRendererProps } from '@inkcre/core'
import type { GitHubList, SolvedGitHub } from '../schema'
import RelatedBlocks from './RelatedBlocks.vue'
import './content.scss'
const props = defineProps<
  SolvedContentRendererProps<SolvedGitHub<GitHubList>> & { compact?: boolean }
>()
const list = computed(() => props.solvedContent.record)
</script>

<template>
  <article class="github-content" :class="{ 'github-content--compact': compact }">
    <header class="github-heading">
      <h2>{{ list.name }}</h2>
      <p class="github-metadata">
        <span>GitHub list</span>
        <span>{{ list.is_private ? 'Private' : 'Public' }}</span>
      </p>
    </header>
    <p v-if="list.description" class="github-description">{{ list.description }}</p>
    <RelatedBlocks v-if="!compact" :groups="solvedContent.groups" />
    <details v-if="!compact && list.slug" class="github-details">
      <summary>List details</summary>
      <p>
        Slug <code>{{ list.slug }}</code>
      </p>
    </details>
  </article>
</template>
