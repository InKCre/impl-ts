<script setup lang="ts">
import { watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { InkPopup } from '@inkcre/ui-web'

const props = withDefaults(defineProps<{ expanded?: boolean; ready?: boolean }>(), { ready: true })
const emit = defineEmits<{ 'update:expanded': [expanded: boolean] }>()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const pages = {
  home: '/',
  explore: '/info-base/graph',
  sources: '/sources',
  extensions: '/extensions',
  peers: '/peers',
  observability: '/observability',
  settings: '/settings',
} as const

function isActive(path: string): boolean {
  return route.path === path || (path !== '/' && route.path.startsWith(`${path}/`))
}

function close(): void {
  emit('update:expanded', false)
}

function onItemClick(path: string, event: MouseEvent): void {
  if (!props.ready) {
    event.preventDefault()
    if (path === pages.settings) window.location.assign(path)
    return
  }
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  void router.push(path)
  close()
}

watch(() => route.fullPath, close)
</script>

<template>
  <InkPopup
    :open="props.expanded"
    position="right"
    class="app-side-panel-popup"
    :aria-label="t('sidePanel.menu')"
    @update:open="close"
  >
    <nav id="app-side-panel" class="app-side-panel" aria-label="Primary">
      <ul class="app-side-panel__list">
        <li v-for="(path, name) in pages" :key="name">
          <a
            :href="path"
            class="app-side-panel__item"
            :aria-current="isActive(path) ? 'page' : undefined"
            :aria-disabled="!props.ready && path !== pages.settings ? 'true' : undefined"
            @click="onItemClick(path, $event)"
          >
            <span class="app-side-panel__item-label">{{ t(`sidePanel.${name}`) }}</span>
          </a>
        </li>
      </ul>
    </nav>
  </InkPopup>
</template>

<style lang="scss" scoped src="./AppSidePanel.scss" />
