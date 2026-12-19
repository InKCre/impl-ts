<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { InkLoading, InkPagination } from '@inkcre/ui-web'
import { readEpub, renderEpubChapter, type EpubBook } from './epub-content'
import { ReadingLimitError } from './file-content'

const props = defineProps<{ bytes: Uint8Array }>()
const { t } = useI18n()
const book = shallowRef<EpubBook>()
const article = shallowRef<HTMLElement>()
const chapter = ref(1)
const status = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref<'readFailed' | 'fileTooLarge'>('readFailed')
const chapterLabel = computed(() =>
  t('infoBase.fileReader.chapterLabel', {
    current: chapter.value,
    total: book.value?.chapters.length ?? 0,
  })
)
const chapterTitle = computed(() => book.value?.chapters[chapter.value - 1]?.title)

function handleError(cause: unknown): void {
  error.value = cause instanceof ReadingLimitError ? 'fileTooLarge' : 'readFailed'
  status.value = 'error'
}

watch(
  () => props.bytes,
  async (bytes, _, onCleanup) => {
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    status.value = 'loading'
    book.value = undefined
    chapter.value = 1
    try {
      const publication = await readEpub(bytes, controller.signal)
      if (!controller.signal.aborted) book.value = publication
    } catch (cause) {
      if (!controller.signal.aborted) handleError(cause)
    }
  },
  { immediate: true }
)

watch(
  [book, chapter, article],
  async ([publication, current, element], _, onCleanup) => {
    if (!publication || !element) return
    const controller = new AbortController()
    let dispose: (() => void) | undefined
    onCleanup(() => {
      controller.abort()
      dispose?.()
      element.replaceChildren()
    })
    status.value = 'loading'
    try {
      const rendered = await renderEpubChapter(publication, current - 1, controller.signal)
      if (controller.signal.aborted) {
        rendered.dispose()
        return
      }
      dispose = rendered.dispose
      element.replaceChildren(rendered.content)
      status.value = 'ready'
    } catch (cause) {
      if (!controller.signal.aborted) handleError(cause)
    }
  },
  { flush: 'post' }
)
</script>

<template>
  <section class="content-epub">
    <h2 v-if="book?.title">{{ book.title }}</h2>
    <div v-if="book" class="content-epub__navigation">
      <div aria-live="polite">
        <span>{{ chapterLabel }}</span>
        <strong v-if="chapterTitle">{{ chapterTitle }}</strong>
      </div>
      <InkPagination
        v-if="book.chapters.length > 1"
        class="file-reader-pagination"
        :current-page="chapter"
        :total-pages="book.chapters.length"
        @page-change="chapter = $event"
      />
    </div>
    <InkLoading v-if="status === 'loading'" :label="t('common.loading')" />
    <p v-else-if="status === 'error'" role="status">
      {{
        error === 'fileTooLarge'
          ? t('infoBase.fileReader.fileTooLarge')
          : t('infoBase.fileReader.readFailed')
      }}
    </p>
    <article
      v-show="status === 'ready'"
      ref="article"
      class="content-epub__article"
      dir="auto"
      :aria-label="chapterTitle || chapterLabel"
    />
  </section>
</template>

<style scoped lang="scss">
.content-epub {
  display: grid;
  gap: sys-var(space, md);
  min-width: 0;

  > h2 {
    margin: 0;
    overflow-wrap: anywhere;
    @include apply-font(title-sm);
  }

  > p {
    margin: 0;
    @include apply-font(body-sm);
  }

  &__navigation {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: sys-var(space, sm);
    color: sys-var(color, text, subtle);
    @include apply-font(body-sm);

    strong {
      margin-inline-start: sys-var(space, sm);
      color: sys-var(color, text, base);
      overflow-wrap: anywhere;
    }
  }

  &__article {
    width: 100%;
    max-width: 68ch;
    margin-inline: auto;
    @include apply-font(body-md);
    line-height: 1.7;
    overflow-wrap: anywhere;

    :deep(img) {
      display: block;
      max-width: 100%;
      height: auto;
      margin: sys-var(space, md) auto;
    }

    :deep(figure) {
      margin-inline: 0;
    }

    :deep(figcaption) {
      color: sys-var(color, text, subtle);
      @include apply-font(body-sm);
    }

    :deep(pre) {
      overflow: auto;
    }

    :deep(table) {
      width: 100%;
      border-collapse: collapse;
    }

    :deep(th),
    :deep(td) {
      padding: sys-var(space, xs);
      border: 1px solid sys-var(color, border, base);
    }

    :deep(blockquote) {
      margin-inline: 0;
      padding-inline-start: sys-var(space, md);
      border-inline-start: 2px solid sys-var(color, border, base);
    }
  }
}
</style>
