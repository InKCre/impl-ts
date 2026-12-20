<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import type { Account, GitHubPreview } from '../schema'
import ContentAccount from './ContentAccount.vue'
defineProps<SolvedContentRendererProps<GitHubPreview<Account>>>()
</script>

<template><ContentAccount v-bind="$props" compact /></template>
