<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import type { Repository, GitHubPreview } from '../schema'
import ContentRepository from './ContentRepository.vue'
defineProps<SolvedContentRendererProps<GitHubPreview<Repository>>>()
</script>

<template><ContentRepository v-bind="$props" compact /></template>
