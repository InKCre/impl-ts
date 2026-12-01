<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, useId } from 'vue'
import { InkButton, InkField } from '@inkcre/ui-web'
import { parseBookmarkExport, type BookmarkExport } from '../../bookmark-export'
import { importBookmarkBatch } from '../../bookmark-import'

const busy = defineModel<boolean>('busy', { required: true })
const inputId = useId()
const archive = shallowRef<BookmarkExport | null>(null)
const error = ref('')
const importing = ref(false)
const confirmedBatches = ref(0)
const lifecycle = new AbortController()
const recordsPerKind = 50

const skipped = computed(
  () => archive.value?.issues.filter((issue) => issue.kind === 'bookmark').length ?? 0
)
const missingDetails = computed(() => (archive.value?.issues.length ?? 0) - skipped.value)
const totalBatches = computed(() => {
  if (!archive.value) return 0
  const { posts, users, media } = archive.value
  return Math.ceil(Math.max(posts.length, users.length, media.length) / recordsPerKind)
})
const finished = computed(
  () => totalBatches.value > 0 && confirmedBatches.value === totalBatches.value
)

async function selectFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  archive.value = null
  confirmedBatches.value = 0
  error.value = ''
  busy.value = true
  try {
    const result = parseBookmarkExport(await file.text())
    if (result.bookmarkIds.length === 0) {
      throw new Error(
        'No bookmarks found. Export from Bookmarks with “Include all metadata” enabled.'
      )
    }
    archive.value = result
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'The selected file could not be read.'
  } finally {
    busy.value = false
  }
}

async function importBookmarks(): Promise<void> {
  const selection = archive.value
  if (!selection || busy.value || finished.value) return
  error.value = ''
  busy.value = true
  importing.value = true
  try {
    while (!lifecycle.signal.aborted && confirmedBatches.value < totalBatches.value) {
      const start = confirmedBatches.value * recordsPerKind
      const end = start + recordsPerKind
      await importBookmarkBatch({
        posts: selection.posts.slice(start, end),
        users: selection.users.slice(start, end),
        media: selection.media.slice(start, end),
      })
      confirmedBatches.value++
    }
  } catch {
    error.value = 'Import paused. Retry to continue from the last confirmed batch.'
  } finally {
    busy.value = false
    importing.value = false
  }
}

onBeforeUnmount(() => lifecycle.abort())
</script>

<template>
  <section class="bookmark-import">
    <h3>Import X bookmarks</h3>
    <p class="bookmark-import__hint">
      Export Bookmarks as JSON from twitter-web-exporter v1.4.3 with “Include all metadata” enabled.
    </p>
    <InkField :for="inputId" label="Bookmarks JSON file">
      <input
        :id="inputId"
        class="bookmark-import__file"
        type="file"
        accept=".json,application/json"
        :disabled="busy"
        @change="selectFile"
      />
    </InkField>
    <template v-if="archive">
      <p v-if="finished" role="status">
        {{ archive.bookmarkIds.length.toLocaleString() }} bookmarks saved as archived posts.
      </p>
      <p v-else>
        {{ archive.bookmarkIds.length.toLocaleString() }} bookmarks will be saved as archived posts.
      </p>
      <p v-if="skipped" class="bookmark-import__hint">
        {{ skipped.toLocaleString() }} unreadable rows in the export.
      </p>
      <p v-if="missingDetails" class="bookmark-import__hint">
        Some posts are missing related posts, author details, or media in the export.
      </p>
      <p v-if="!finished && (importing || confirmedBatches)" role="status">
        {{ confirmedBatches }} of {{ totalBatches }} batches saved.
      </p>
      <div v-if="!finished">
        <InkButton
          :text="error ? 'Retry import' : 'Import bookmarks'"
          theme="primary"
          :disabled="busy"
          :is-loading="importing"
          @click="importBookmarks"
        />
      </div>
    </template>
    <p v-if="error" class="bookmark-import__error" role="alert">{{ error }}</p>
  </section>
</template>

<style lang="scss" scoped>
.bookmark-import {
  display: grid;
  gap: sys-var(space, md);

  h3,
  p {
    margin: 0;
  }

  h3 {
    @include apply-font(title-sm);
  }

  &__file {
    max-width: 100%;
    font: inherit;
  }

  &__hint {
    color: sys-var(color, text, subtle);
    @include apply-font(body-sm);
  }

  &__error {
    color: sys-var(color, feedback, error);
    @include apply-font(body-sm);
  }
}
</style>
