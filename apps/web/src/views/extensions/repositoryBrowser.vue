<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { githubReleasesQuery } from '@/queries/extensions'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { InkButton, InkDropdown, InkForm, InkInput } from '@inkcre/ui-web'
import { searchGitHubExtensionRepositories } from '@inkcre/core'

const { t } = useI18n()
const router = useRouter()
const repositoryUrl = ref('')
const search = reactive(
  useQuery({
    queryKey: ['github-repositories'],
    queryFn: () => searchGitHubExtensionRepositories(),
    enabled: false,
    gcTime: 0,
  })
)
const submitted = ref<string>()
const catalog = reactive(useQuery(() => githubReleasesQuery(submitted.value)))
const browse = computed(() => (submitted.value === undefined ? search : catalog))
const repositoryOptions = computed(() =>
  (search.data ?? []).map((value) => ({ value, label: value.replace('https://github.com/', '') }))
)
const releases = computed(() => catalog.data ?? [])
const extensionName = ref('')
const releaseId = ref('')
const extensionOptions = computed(() =>
  [...new Set(releases.value.map(({ name }) => name))]
    .sort()
    .map((name) => ({ label: name, value: name }))
)
const extensionReleases = computed(() =>
  releases.value.filter((release) => release.name === extensionName.value)
)
const releaseOptions = computed(() =>
  extensionReleases.value.map((release) => ({
    label: `v${release.version} · ${t(release.distribution === 'python' ? 'extension.hostCore' : 'extension.hostWeb')}`,
    value: release.tag,
  }))
)
watch(releases, () => chooseExtension(extensionOptions.value[0]?.value ?? ''))

function searchRepositories() {
  submitted.value = undefined
  void search.refetch()
}

function chooseExtension(name: string | number): void {
  extensionName.value = String(name)
  const preferred =
    extensionReleases.value.find(({ version }) => !version.includes('-')) ??
    extensionReleases.value[0]
  releaseId.value = preferred?.tag ?? ''
}

function chooseRepository(value: string | number) {
  repositoryUrl.value = String(value)
  if (submitted.value === repositoryUrl.value) void catalog.refetch()
  else submitted.value = repositoryUrl.value
}

function continueToInstall(): void {
  const release = releases.value.find((item) => item.tag === releaseId.value)
  if (!release) return
  void router.push({
    path: '/extensions',
    query: {
      install: release.name,
      version: release.version,
      distribution: release.distribution,
      source_repository: release.repository,
    },
  })
}
</script>

<template>
  <h2>{{ t('extension.browseRepositories') }}</h2>
  <InkForm layout="col" @submit="chooseRepository(repositoryUrl)">
    <InkInput
      v-model="repositoryUrl"
      :label="t('extension.repositoryUrl')"
      placeholder="https://github.com/owner/repository"
      :disabled="browse.isFetching"
    />
    <div class="repository-browser__actions">
      <InkButton
        native-type="submit"
        :text="t('extension.loadReleases')"
        :disabled="browse.isFetching || !repositoryUrl.trim()"
      />
      <InkButton
        :text="t('extension.searchRepositories')"
        :disabled="browse.isFetching"
        @click="searchRepositories"
      />
    </div>
  </InkForm>
  <p v-if="browse.isFetching" role="status">{{ t('common.loading') }}</p>
  <p v-else-if="browse.error" role="alert">{{ browse.error.message }}</p>
  <p v-else-if="browse.data?.length === 0" role="status">
    {{ t(submitted === undefined ? 'extension.noRepositories' : 'extension.noRepositoryReleases') }}
  </p>
  <InkDropdown
    v-if="repositoryOptions.length"
    :model-value="repositoryUrl"
    :label="t('extension.repository')"
    :options="repositoryOptions"
    :disabled="browse.isFetching"
    @update:model-value="chooseRepository"
  />
  <template v-if="catalog.isSuccess && !catalog.isFetching && extensionOptions.length">
    <InkDropdown
      :model-value="extensionName"
      :label="t('extension.title')"
      :options="extensionOptions"
      @update:model-value="chooseExtension"
    />
    <InkDropdown v-model="releaseId" :label="t('extension.version')" :options="releaseOptions" />
    <InkButton
      theme="primary"
      :text="t('extension.continueToInstall')"
      :disabled="!releaseId"
      @click="continueToInstall"
    />
  </template>
</template>

<style scoped lang="scss">
.repository-browser__actions {
  display: flex;
  flex-wrap: wrap;
  gap: sys-var(space, sm);
}
</style>
