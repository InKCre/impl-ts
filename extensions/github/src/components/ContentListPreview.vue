<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import type { GitHubList, GitHubPreview } from '../schema'
import ContentList from './ContentList.vue'
defineProps<SolvedContentRendererProps<GitHubPreview<GitHubList>>>()
</script>

<template><ContentList v-bind="$props" compact /></template>
