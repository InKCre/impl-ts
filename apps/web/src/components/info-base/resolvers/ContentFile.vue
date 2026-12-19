<script setup lang="ts">
import { computed, defineAsyncComponent, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ByteSolvedContent, SolvedContentRendererProps } from '@inkcre/core'
import { formatFileSize, readFileText } from './file-content'

const ContentPdf = defineAsyncComponent(() => import('./ContentPdf.vue'))
const ContentEpub = defineAsyncComponent(() => import('./ContentEpub.vue'))
const ContentZip = defineAsyncComponent(() => import('./ContentZip.vue'))

const props = defineProps<SolvedContentRendererProps<ByteSolvedContent>>()
const { t, locale } = useI18n()
const kind = computed(() => props.resolver.block.resolver.split('.')[1])
const reader = computed(() => {
  if (kind.value === 'pdf') return ContentPdf
  if (kind.value === 'epub') return ContentEpub
  if (kind.value === 'zip') return ContentZip
  return undefined
})
const plainText = computed(() => (reader.value ? null : readFileText(props.solvedContent.content)))
const fileSize = computed(() => formatFileSize(props.solvedContent.byte_size, locale.value))
const filename = computed(() =>
  ['block-' + props.resolver.block.id, reader.value ? kind.value : null].filter(Boolean).join('.')
)
const plainTextUrl = shallowRef<string>()
const openUrl = computed(() => (reader.value ? props.solvedContent.objectUrl : plainTextUrl.value))

watch(
  plainText,
  (preview, _, onCleanup) => {
    plainTextUrl.value = undefined
    if (!preview) return
    // A generic file may contain HTML or SVG. Open text as plain text only.
    const blob = new Blob([props.solvedContent.content as BlobPart], {
      type: 'text/plain;charset=' + preview.encoding,
    })
    const url = URL.createObjectURL(blob)
    plainTextUrl.value = url
    onCleanup(() => URL.revokeObjectURL(url))
  },
  { immediate: true }
)
</script>

<template>
  <section class="content-file">
    <header class="content-file__toolbar">
      <div class="content-file__properties">
        <strong>{{ reader ? kind?.toUpperCase() : t('infoBase.fileReader.file') }}</strong>
        <span>{{ fileSize }}</span>
      </div>
      <div class="content-file__actions">
        <a v-if="openUrl" :href="openUrl" target="_blank" rel="noopener noreferrer">
          {{ t('infoBase.fileReader.open') }}
        </a>
        <a :href="solvedContent.objectUrl" :download="filename">
          {{ t('infoBase.fileReader.download') }}
        </a>
      </div>
    </header>

    <component :is="reader" v-if="reader" :bytes="solvedContent.content" />
    <template v-else-if="plainText">
      <pre class="content-file__text" dir="auto" tabindex="0">{{ plainText.text }}</pre>
      <p v-if="plainText.truncated" class="content-file__note">
        {{ t('infoBase.fileReader.textTruncated') }}
      </p>
    </template>
    <p v-else class="content-file__note">{{ t('infoBase.fileReader.noPreview') }}</p>
  </section>
</template>

<style lang="scss" scoped>
.content-file {
  display: grid;
  gap: sys-var(space, md);
  min-width: 0;

  &__toolbar,
  &__properties,
  &__actions {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: sys-var(space, sm);
  }

  &__toolbar {
    justify-content: space-between;
    gap: sys-var(space, md);
    padding-block-end: sys-var(space, sm);
    border-bottom: 1px solid sys-var(color, border, base);
    @include apply-font(body-sm);
  }

  &__properties span,
  &__note {
    color: sys-var(color, text, subtle);
  }

  &__actions {
    gap: sys-var(space, md);

    a {
      color: inherit;
      text-underline-offset: 0.2em;
    }
  }

  &__text {
    margin: 0;
    padding: sys-var(space, md);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: sys-var(color, surface, subtle);
    @include apply-font(body-sm, $mono: true);
  }

  &__note {
    margin: 0;
    @include apply-font(body-sm);
  }

  :deep(.file-reader-pagination) {
    max-width: 100%;
    flex-wrap: wrap;
  }
}
</style>
