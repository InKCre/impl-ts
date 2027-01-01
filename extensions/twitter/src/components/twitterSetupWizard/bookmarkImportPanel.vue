<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, useId } from 'vue'
import { InkButton, InkField } from '@inkcre/ui-web'
import { parseBookmarkExport, type BookmarkExport } from '../../bookmark-export'
import { importBookmarkBatch, saveBookmarkList } from '../../bookmark-import'

import { readBookmarkActor } from '../../setup-api'

const busy = defineModel<boolean>('busy', { required: true })
const inputId = useId()
const actor = ref('')
const postsOnly = ref(false)
const complete = ref(false)
const capturedAt = ref('')
const locked = ref(false)
const valid = computed(
  () =>
    postsOnly.value ||
    (/^[1-9][0-9]*$/.test(actor.value) &&
      (!complete.value ||
        (!skipped.value &&
          !!capturedAt.value &&
          new Date(capturedAt.value).getTime() <= Date.now())))
)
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
  const { posts, media } = archive.value
  return (
    Math.ceil(Math.max(posts.length, media.length) / recordsPerKind) + (postsOnly.value ? 0 : 1)
  )
})
const finished = computed(
  () => totalBatches.value > 0 && confirmedBatches.value === totalBatches.value
)

async function selectFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  archive.value = null
  locked.value = false
  complete.value = false
  capturedAt.value = ''
  actor.value = ''
  postsOnly.value = false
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
    actor.value = await readBookmarkActor().catch(() => '')
    archive.value = result
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'The selected file could not be read.'
  } finally {
    busy.value = false
  }
}

async function importBookmarks(): Promise<void> {
  const selection = archive.value
  if (!selection || busy.value || finished.value || !valid.value) return
  locked.value = true
  error.value = ''
  busy.value = true
  importing.value = true
  try {
    while (!lifecycle.signal.aborted && confirmedBatches.value < totalBatches.value) {
      if (!postsOnly.value && confirmedBatches.value === totalBatches.value - 1) {
        await saveBookmarkList(
          actor.value,
          selection.bookmarkIds,
          complete.value ? capturedAt.value : undefined
        )
        confirmedBatches.value++
        break
      }
      const start = confirmedBatches.value * recordsPerKind
      const end = start + recordsPerKind
      await importBookmarkBatch({
        posts: selection.posts.slice(start, end),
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
      Posts keep author IDs. The import leaves user profiles unchanged.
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
        {{ archive.bookmarkIds.length.toLocaleString() }}
        {{
          postsOnly
            ? 'posts archived without membership.'
            : 'bookmarks saved for X user ' + actor + '.'
        }}
      </p>
      <p v-else>{{ archive.bookmarkIds.length.toLocaleString() }} bookmarks in file order.</p>
      <fieldset v-if="!finished" :disabled="locked || busy">
        <legend>Bookmark owner</legend>
        <label><input type="checkbox" v-model="postsOnly" /> Archive posts only</label>
        <template v-if="!postsOnly">
          <label
            >X user ID of the account that saved these bookmarks
            <input
              v-model.trim="actor"
              type="text"
              inputmode="numeric"
              pattern="[1-9][0-9]*"
              placeholder="Numeric ID, not @handle"
            />
          </label>
          <p class="bookmark-import__hint">
            The file identifies the authors, not the owner. By default this records history only.
          </p>
          <label
            ><input type="checkbox" v-model="complete" :disabled="!!skipped" /> This is a complete,
            unfiltered list for this account</label
          >
          <label v-if="complete"
            >Snapshot time (local)
            <input v-model="capturedAt" type="datetime-local" required />
            <span class="bookmark-import__hint"
              >Items missing from this list will be marked absent at this time. Use a past time.
              Nothing changes on X.</span
            >
          </label>
        </template>
      </fieldset>
      <p v-if="skipped" class="bookmark-import__hint">
        {{ skipped.toLocaleString() }} unreadable rows in the export.
      </p>
      <p v-if="missingDetails" class="bookmark-import__hint">
        Some posts are missing related posts or media in the export.
      </p>
      <p v-if="!finished && (importing || confirmedBatches)" role="status">
        {{ confirmedBatches }} of {{ totalBatches }} batches saved.
      </p>
      <div v-if="!finished">
        <InkButton
          :text="error ? 'Retry import' : 'Import bookmarks'"
          theme="primary"
          :disabled="busy || !valid"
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

  fieldset,
  label {
    display: grid;
    gap: sys-var(space, sm);
    min-width: 0;
  }
  label:has(input[type='checkbox']) {
    display: flex;
    align-items: center;
  }
  input:not([type='checkbox']) {
    min-width: 0;
    padding: sys-var(space, sm);
    font: inherit;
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
