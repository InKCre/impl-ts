<script setup lang="ts">
import { computed, inject, onUnmounted, ref } from 'vue'
import { getInfoBaseRouter } from '@inkcre/core'
import { INK_I18N_KEY, InkButton } from '@inkcre/ui-web'
import AttachmentPreview from './AttachmentPreview.vue'
import type { Attachment } from '../attachment'

const props = defineProps<
  Attachment & {
    contentId?: number | null
    materialize?: () => Promise<number>
  }
>()

const i18n = inject(INK_I18N_KEY, undefined)
const tr = (en: string, zh: string) => (i18n?.locale.value.startsWith('zh') ? zh : en)
const working = ref(false)
const error = ref('')
const materializedId = ref<number>()
const id = computed(() => props.contentId ?? materializedId.value)

let mounted = true
onUnmounted(() => {
  mounted = false
})

async function openAttachment() {
  if (working.value) return
  working.value = true
  error.value = ''
  try {
    let target = id.value
    if (target == null && props.materialize) {
      target = await props.materialize()
      materializedId.value = target
    }
    if (mounted && target != null) {
      await getInfoBaseRouter().push({ name: 'solved-content', block: target })
    }
  } catch {
    error.value =
      id.value == null
        ? tr('Unable to fetch the attachment. Try again.', '暂时无法下载附件，请重试。')
        : tr('Unable to open the attachment. Try again.', '暂时无法打开附件，请重试。')
  } finally {
    working.value = false
  }
}
</script>

<template>
  <div class="attachment">
    <AttachmentPreview :name="name" :media-type="mediaType" :size="size" />
    <InkButton
      v-if="id != null || materialize"
      size="sm"
      :text="id == null ? tr('Fetch and open', '下载并打开') : tr('Open attachment', '打开附件')"
      :aria-label="
        (id == null ? tr('Fetch and open', '下载并打开') : tr('Open attachment', '打开附件')) +
        ' · ' +
        name
      "
      :is-loading="working"
      @click="openAttachment"
    />
    <small v-else>{{ tr('Attachment content unavailable', '附件内容暂不可用') }}</small>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.attachment {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sys-space-sm);
  padding-block: var(--sys-space-sm);
  border-block-end: 1px solid var(--sys-color-border-base);
}

small,
p {
  color: var(--sys-color-text-subtle);
}

p {
  flex-basis: 100%;
  margin: 0;
}
</style>
