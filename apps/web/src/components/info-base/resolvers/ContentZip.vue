<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { InkInput, InkLoading, InkPagination } from '@inkcre/ui-web'
import type { Entry } from '@zip.js/zip.js'
import { listArchive } from './archive-content'
import { formatFileSize, ReadingLimitError } from './file-content'

const PAGE_SIZE = 40
const props = defineProps<{ bytes: Uint8Array }>()
const { t, locale } = useI18n()
const entries = shallowRef<Entry[]>()
const query = ref('')
const page = ref(1)
const error = ref<'readFailed' | 'fileTooLarge'>()
const matches = computed(() => {
  const filter = query.value.trim().toLocaleLowerCase()
  return entries.value?.filter((entry) => entry.filename.toLocaleLowerCase().includes(filter)) ?? []
})
const pageCount = computed(() => Math.ceil(matches.value.length / PAGE_SIZE))
const visibleEntries = computed(() =>
  matches.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE)
)

watch(query, () => {
  page.value = 1
})
watch(
  () => props.bytes,
  async (bytes, _, onCleanup) => {
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    entries.value = undefined
    error.value = undefined
    query.value = ''
    page.value = 1
    try {
      const listing = await listArchive(bytes, controller.signal)
      if (!controller.signal.aborted) entries.value = listing
    } catch (cause) {
      if (!controller.signal.aborted)
        error.value = cause instanceof ReadingLimitError ? 'fileTooLarge' : 'readFailed'
    }
  },
  { immediate: true }
)
</script>

<template>
  <div class="content-zip">
    <p v-if="error" role="status">
      {{
        error === 'fileTooLarge'
          ? t('infoBase.fileReader.fileTooLarge')
          : t('infoBase.fileReader.readFailed')
      }}
    </p>
    <InkLoading v-else-if="!entries" :label="t('common.loading')" />
    <p v-else-if="!entries.length">{{ t('infoBase.fileReader.archiveEmpty') }}</p>
    <template v-else>
      <div class="content-zip__toolbar">
        <span aria-live="polite">{{
          t('infoBase.fileReader.archiveEntries', matches.length)
        }}</span>
        <InkInput
          v-model="query"
          class="content-zip__filter"
          native-type="search"
          :placeholder="t('infoBase.fileReader.archiveSearch')"
          :aria-label="t('infoBase.fileReader.archiveSearch')"
        />
      </div>
      <table v-if="visibleEntries.length">
        <thead>
          <tr>
            <th scope="col">{{ t('infoBase.fileReader.archiveName') }}</th>
            <th scope="col">{{ t('infoBase.fileReader.archiveSize') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(entry, index) in visibleEntries" :key="index">
            <td>
              <span
                :class="entry.directory ? 'i-mdi-folder-outline' : 'i-mdi-file-outline'"
                aria-hidden="true"
              />
              <bdi>{{ entry.filename }}</bdi>
              <small v-if="entry.encrypted">{{ t('infoBase.fileReader.encrypted') }}</small>
            </td>
            <td>{{ entry.directory ? '—' : formatFileSize(entry.uncompressedSize, locale) }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else>{{ t('infoBase.fileReader.archiveNoMatches') }}</p>
      <InkPagination
        v-if="pageCount > 1"
        class="file-reader-pagination"
        :current-page="page"
        :total-pages="pageCount"
        @page-change="page = $event"
      />
    </template>
  </div>
</template>

<style scoped lang="scss">
.content-zip {
  display: grid;
  gap: sys-var(space, md);
  min-width: 0;
  @include apply-font(body-sm);

  &__toolbar {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: sys-var(space, sm);
    color: sys-var(color, text, subtle);
  }

  &__filter {
    width: min(100%, 16rem);
  }

  table {
    width: 100%;
    border-collapse: collapse;
  }

  th,
  td {
    padding: sys-var(space, sm);
    border-bottom: 1px solid sys-var(color, border, base);
    text-align: start;
    overflow-wrap: anywhere;
  }

  th:last-child,
  td:last-child {
    width: 1%;
    text-align: end;
    white-space: nowrap;
  }

  td > span,
  td > small {
    margin-inline-end: sys-var(space, xs);
    color: sys-var(color, text, subtle);
  }

  td > small {
    margin-inline-start: sys-var(space, xs);
  }

  p {
    margin: 0;
  }
}
</style>
