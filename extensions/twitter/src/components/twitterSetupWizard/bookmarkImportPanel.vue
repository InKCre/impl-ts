<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import { InkButton, InkDropdown, InkField } from '@inkcre/ui-web'
import { parseBookmarkExport, type BookmarkExport } from '../../bookmark-export'
import {
  supplementTwitterArchive,
  type CorePeerCandidate,
  type TwitterArchiveBatch,
} from '../../setup-api'

const props = defineProps<{
  candidates: CorePeerCandidate[]
  preferredPeerId: string | number | null
}>()
const busy = defineModel<boolean>('busy', { required: true })
const inputId = useId()
const archive = shallowRef<BookmarkExport | null>(null)
const peerId = ref<string | number | null>(null)
const error = ref('')
const importing = ref(false)
const confirmedBatches = ref(0)
const lifecycle = new AbortController()
const recordsPerKind = 50

const peers = computed(() => props.candidates.filter((c) => c.enabled && c.bookmarkImportAvailable))
const peer = computed(() => peers.value.find((c) => c.peer.id === peerId.value)?.peer)
const options = computed(() =>
  peers.value.map(({ peer }) => ({ value: peer.id, label: peer.name }))
)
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

watch(
  peers,
  (next) => {
    if (next.some((c) => c.peer.id === peerId.value)) return
    const preferred = next.find((c) => c.peer.id === props.preferredPeerId)
    peerId.value = (preferred ?? next[0])?.peer.id ?? null
  },
  { immediate: true }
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
  const destination = peer.value
  if (!selection || !destination || busy.value || finished.value) return
  error.value = ''
  busy.value = true
  importing.value = true
  try {
    while (confirmedBatches.value < totalBatches.value) {
      const start = confirmedBatches.value * recordsPerKind
      const end = start + recordsPerKind
      const batch: TwitterArchiveBatch = {
        posts: selection.posts.slice(start, end),
        users: selection.users.slice(start, end),
        media: selection.media.slice(start, end),
      }
      await supplementTwitterArchive(destination, batch, lifecycle.signal)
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
    <InkDropdown
      v-if="options.length > 1"
      v-model="peerId"
      :options="options"
      label="Import Peer"
      :editable="!busy && confirmedBatches === 0"
    />
    <p v-if="!peer" class="bookmark-import__hint">
      Connect a Peer with a Twitter extension that supports bookmark import.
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
          :disabled="busy || !peer"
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
