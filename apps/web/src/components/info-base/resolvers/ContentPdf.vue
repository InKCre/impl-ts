<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { InkLoading, InkPagination } from '@inkcre/ui-web'
import { AnnotationMode, getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

const props = defineProps<{ bytes: Uint8Array }>()
const { t } = useI18n()
const pdf = shallowRef<PDFDocumentProxy>()
const canvas = shallowRef<HTMLCanvasElement>()
const page = ref(1)
const status = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref<'readFailed' | 'pdfLocked' | 'fileTooLarge'>('readFailed')
const errorMessage = computed(() => {
  if (error.value === 'pdfLocked') return t('infoBase.fileReader.pdfLocked')
  if (error.value === 'fileTooLarge') return t('infoBase.fileReader.fileTooLarge')
  return t('infoBase.fileReader.readFailed')
})
const pageLabel = computed(() =>
  t('infoBase.fileReader.pageLabel', {
    current: page.value,
    total: pdf.value?.numPages ?? 0,
  })
)

GlobalWorkerOptions.workerSrc = workerUrl

watch(
  () => props.bytes,
  async (bytes, _, onCleanup) => {
    status.value = 'loading'
    pdf.value = undefined
    page.value = 1
    if (bytes.byteLength > 128 * 1024 * 1024) {
      error.value = 'fileTooLarge'
      status.value = 'error'
      return
    }

    // PDF.js transfers the byte buffer to its worker. Preserve the resolver's bytes for downloads.
    const task = getDocument({
      data: bytes.slice(),
      enableXfa: false,
      useWasm: false,
      useWorkerFetch: false,
      maxImageSize: 16_000_000,
    })
    let active = true
    onCleanup(() => {
      active = false
      void task.destroy().catch(() => {})
    })
    try {
      const document = await task.promise
      if (active) pdf.value = document
    } catch (cause) {
      if (!active) return
      error.value =
        cause instanceof Error && cause.name === 'PasswordException' ? 'pdfLocked' : 'readFailed'
      status.value = 'error'
    }
  },
  { immediate: true }
)

watch(
  [pdf, page, canvas],
  async ([document, number, surface], _, onCleanup) => {
    if (!document || !surface) return
    status.value = 'loading'
    let active = true
    let cancel: (() => void) | undefined
    onCleanup(() => {
      active = false
      cancel?.()
    })
    try {
      const sheet = await document.getPage(number)
      if (!active) return
      const { width, height } = sheet.getViewport({ scale: 1 })
      if (!(width > 0 && height > 0 && Number.isFinite(width * height)))
        throw new Error('Invalid PDF page size')
      const scale = Math.min(1800 / width, 4096 / height, Math.sqrt(6_000_000 / (width * height)))
      const viewport = sheet.getViewport({ scale })
      surface.width = Math.max(1, Math.ceil(viewport.width))
      surface.height = Math.max(1, Math.ceil(viewport.height))
      const rendering = sheet.render({
        canvas: surface,
        viewport,
        annotationMode: AnnotationMode.DISABLE,
      })
      cancel = () => rendering.cancel()
      await rendering.promise
      if (active) status.value = 'ready'
    } catch {
      if (!active) return
      error.value = 'readFailed'
      status.value = 'error'
    }
  },
  { flush: 'post' }
)
</script>

<template>
  <div class="content-pdf">
    <div v-if="pdf" class="content-pdf__navigation">
      <span aria-live="polite">{{ pageLabel }}</span>
      <InkPagination
        v-if="pdf.numPages > 1"
        class="file-reader-pagination"
        :current-page="page"
        :total-pages="pdf.numPages"
        @page-change="page = $event"
      />
    </div>
    <InkLoading v-if="status === 'loading'" :label="t('common.loading')" />
    <p v-else-if="status === 'error'" role="status">{{ errorMessage }}</p>
    <canvas
      v-if="pdf"
      v-show="status === 'ready'"
      ref="canvas"
      role="img"
      :aria-label="pageLabel"
    />
  </div>
</template>

<style lang="scss" scoped>
.content-pdf {
  display: grid;
  gap: sys-var(space, md);
  min-width: 0;

  &__navigation {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: sys-var(space, sm);
    color: sys-var(color, text, subtle);
    @include apply-font(body-sm);
  }

  canvas {
    display: block;
    width: 100%;
    height: auto;
    box-sizing: border-box;
    border: 1px solid sys-var(color, border, base);
  }

  p {
    margin: 0;
    @include apply-font(body-sm);
  }
}
</style>
