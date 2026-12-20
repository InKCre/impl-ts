<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { InkButton, InkDropdown } from '@inkcre/ui-web'
import {
  BrowserAccess,
  BrowserAutomationError,
  configStore,
  getInfoBaseRouter,
  signDatabaseToken,
} from '@inkcre/core'
import { CoverArchive, coverAddress } from './cover.ts'

const props = defineProps<{ videoId: number; coverUrl?: string }>()
const router = getInfoBaseRouter()
const coverId = ref<number | null>(null)
const archive = shallowRef<CoverArchive>()
const targets = ref<{ label: string; value: number }[]>([])
const browsers = ref<{ label: string; value: string }[]>([])
const selectedStorage = ref<string | number>('')
const selectedBrowser = ref<string | number>('')
const expanded = ref(false)
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const unavailable = computed(() => {
  if (!coverAddress(props.coverUrl)) return '这条记录没有可保存的 B 站封面地址。'
  if (!archive.value) return '暂时无法读取封面存档。'
  return ''
})

watch(
  () =>
    [
      props.videoId,
      configStore.metaConfig.INKCRE_PGREST_URL,
      configStore.metaConfig.INKCRE_JWT_SECRET,
    ] as const,
  async ([videoId, url, secret], _previous, onCleanup) => {
    let stale = false
    onCleanup(() => {
      stale = true
    })
    coverId.value = null
    archive.value = undefined
    expanded.value = false
    loading.value = true
    saving.value = false
    error.value = ''
    try {
      const current = new CoverArchive(url, () => signDatabaseToken(secret))
      const saved = await current.find(videoId)
      if (stale) return
      archive.value = current
      coverId.value = saved
    } catch {
      if (!stale) error.value = '无法读取封面存档，请重新打开视频重试。'
    } finally {
      if (!stale) loading.value = false
    }
  },
  { immediate: true }
)

async function chooseTarget() {
  const current = archive.value
  if (!current || unavailable.value) return
  expanded.value = true
  loading.value = true
  error.value = ''
  targets.value = []
  selectedStorage.value = ''
  try {
    browsers.value = BrowserAccess.bindings().map(({ name, provider }) => ({
      label: name,
      value: provider,
    }))
    selectedBrowser.value = browsers.value.length === 1 ? browsers.value[0]!.value : ''
    const values = await current.storage.listTargets()
    if (archive.value !== current) return
    targets.value = values.map(({ id, label }) => ({ label, value: id }))
    if (values.length === 1) selectedStorage.value = values[0]!.id
  } catch (cause) {
    if (archive.value === current)
      error.value =
        cause instanceof BrowserAutomationError ? cause.message : '无法读取可写存储，请重新选择。'
  } finally {
    if (archive.value === current) loading.value = false
  }
}

async function save() {
  const current = archive.value
  const target = selectedStorage.value
  const provider = selectedBrowser.value
  if (!current || saving.value || !targets.value.some((item) => item.value === target)) return
  if (typeof target !== 'number' || typeof provider !== 'string' || !provider) return
  saving.value = true
  error.value = ''
  try {
    const saved = await current.save(props.videoId, target, provider)
    if (archive.value === current) coverId.value = saved
  } catch (cause) {
    if (archive.value === current) {
      error.value = cause instanceof Error ? cause.message : '保存封面失败，请稍后重试。'
    }
  } finally {
    if (archive.value === current) saving.value = false
  }
}
</script>

<template>
  <div class="bilibili-cover">
    <InkButton
      v-if="coverId !== null"
      size="sm"
      text="打开已保存的封面"
      @click="router.push({ name: 'solved-content', block: coverId })"
    />
    <template v-else-if="expanded">
      <InkDropdown
        v-if="targets.length"
        v-model="selectedStorage"
        label="可写存储"
        placeholder="选择存储或存储池"
        :options="targets"
        :disabled="saving"
      />
      <p v-else-if="!loading && !error">当前 Web Peer 没有可用的可写存储。</p>
      <InkDropdown
        v-if="browsers.length > 1"
        v-model="selectedBrowser"
        label="读取封面的浏览器"
        placeholder="选择已授权的浏览器"
        :options="browsers"
        :disabled="saving"
      />
      <p v-else-if="!browsers.length && !error">请在 B 站插件设置中选择已授权的浏览器。</p>
      <div class="bilibili-cover-actions">
        <InkButton
          size="sm"
          theme="primary"
          text="保存封面"
          :disabled="loading || selectedStorage === '' || !selectedBrowser"
          :is-loading="saving"
          @click="save"
        />
        <InkButton size="sm" text="取消" :disabled="saving || loading" @click="expanded = false" />
      </div>
      <p v-if="loading" role="status">正在查找可写存储…</p>
    </template>
    <span v-else :title="unavailable">
      <InkButton
        size="sm"
        text="保存封面…"
        :is-loading="loading"
        :disabled="!!unavailable"
        @click="chooseTarget"
      />
    </span>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.bilibili-cover {
  display: grid;
  gap: 0.5rem;
  justify-items: start;
  min-width: 0;
}
.bilibili-cover-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.bilibili-cover p {
  margin: 0;
}
</style>
