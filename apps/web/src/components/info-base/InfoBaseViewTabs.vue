<script setup lang="ts">
import { computed } from 'vue'
import { infoRouteName } from '@/router'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { InkTabs, type InkTab } from '@inkcre/ui-web'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const currentView = computed(() => route.meta.info?.view ?? 'list')

const tabs = computed<InkTab[]>(() => [
  { value: 'list', label: t('infoBase.view.list') },
  { value: 'graph', label: t('infoBase.view.graph') },
])

function onSwitch(value: string): void {
  const info = route.meta.info
  if (!info || value === info.view || (value !== 'graph' && value !== 'list')) return
  void router.push({
    name: infoRouteName(value, info.page),
    params: route.params,
    query: route.query,
  })
}
</script>

<template>
  <InkTabs
    :model-value="currentView"
    :tabs="tabs"
    :label="t('infoBase.view.label')"
    @update:model-value="onSwitch"
  />
</template>
