<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import type { MailFact } from '../../schema'
import ContentMailFact from './contentMailFact.vue'

const props = defineProps<SolvedContentRendererProps<MailFact>>()
</script>

<template>
  <ContentMailFact v-bind="props" preview />
</template>
