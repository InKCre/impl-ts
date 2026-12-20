<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { InkInput, InkDropdown, InkForm, InkButton, InkLoading } from '@inkcre/ui-web'
import SchemaConfigEditor from '@/components/schemaConfigEditor/schemaConfigEditor.vue'
import { SourceType, Source, SourceForm } from '@inkcre/core'
import { sourceQuery, sourcesQuery } from '@/queries/sources'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ disabled?: boolean; source?: Source }>()
const emit = defineEmits<{ created: [id: number] }>()
const client = useQueryClient()
const { t } = useI18n()
const {
  data: sourceTypes,
  isFetching: typesLoading,
  error: typesError,
  refetch: loadTypes,
} = useQuery({ queryKey: ['sourceTypes'], queryFn: () => SourceType.getAll() })
const typeOptions = computed(
  () => sourceTypes.value?.map((type) => ({ label: type.id, value: type.id })) ?? []
)

function toDraft(source?: Source) {
  return {
    nickname: source ? source.nickname : '',
    type: source?.type ?? '',
    config: JSON.stringify(source?.config ?? {}, null, 2),
  }
}
const initial = computed(() => toDraft(props.source))
const draft = ref({ ...initial.value })
const validated = ref<string>()
const currentSourceType = computed(() =>
  sourceTypes.value?.find((item) => item.id === draft.value.type)
)
watch(
  currentSourceType,
  () => {
    validated.value = undefined
  },
  { flush: 'sync' }
)
const typeChanged = computed(() => draft.value.type !== initial.value.type)
const configChanged = computed(
  () => typeChanged.value || draft.value.config !== initial.value.config
)
const nicknameChanged = computed(() => draft.value.nickname !== initial.value.nickname)
const isDirty = computed(() => nicknameChanged.value || configChanged.value)
const canSave = computed(() => {
  if (props.source && !configChanged.value) return nicknameChanged.value
  return (
    !typesLoading.value &&
    !typesError.value &&
    !!currentSourceType.value &&
    validated.value === draft.value.config
  )
})

const {
  mutate,
  isPending: saving,
  isError,
  isSuccess,
} = useMutation({
  mutationFn: () => {
    const { nickname, type, config } = draft.value
    if (!props.source)
      return SourceForm.parse({ nickname, type, config: JSON.parse(config) }).create()
    return props.source.update({
      ...(nicknameChanged.value && { nickname }),
      ...(typeChanged.value && { type }),
      ...(configChanged.value && { config: Source.shape.config.parse(JSON.parse(config)) }),
    })
  },
})
async function saved(source: Source) {
  if (props.source) {
    client.setQueryData(sourceQuery(source.id).queryKey, source)
    client.removeQueries(sourcesQuery)
    draft.value = toDraft(source)
    return
  }
  // A pending read can still hold a snapshot from before the insert.
  const pending = client.isFetching(sourcesQuery)
  await client.cancelQueries(sourcesQuery)
  client.setQueryData(sourcesQuery.queryKey, (rows) => [
    source,
    ...(rows ?? []).filter((row) => row.id !== source.id),
  ])
  if (pending) void client.invalidateQueries(sourcesQuery)
  emit('created', source.id)
}
const disabled = computed(() => props.disabled || saving.value)
defineExpose({ isDirty, saving })
</script>

<template>
  <InkForm
    class="source-form"
    layout="col"
    @submit="canSave && !disabled && mutate(undefined, { onSuccess: saved })"
  >
    <InkInput v-model="draft.nickname" :label="t('source.nickname')" :disabled="disabled" />
    <InkDropdown
      v-model="draft.type"
      :options="typeOptions"
      :label="t('source.type')"
      :disabled="disabled || typesLoading"
    />
    <InkLoading v-if="typesLoading" variant="spinner" size="xs" :label="t('source.typesLoading')" />
    <div v-else-if="typesError" class="source-form__error">
      <p role="alert" class="text-feedback-error">{{ t('source.typesFailed') }}</p>
      <InkButton :text="t('source.retry')" theme="subtle" size="sm" @click="loadTypes()" />
    </div>
    <p
      v-else-if="!sourceTypes?.length || (draft.type && !currentSourceType)"
      role="alert"
      class="text-feedback-error"
    >
      {{ t('source.typeUnavailable') }}
    </p>
    <SchemaConfigEditor
      v-model="draft.config"
      :schema="currentSourceType?.config_schema"
      :label="t('source.config')"
      :placeholder="t('source.configPlaceholder')"
      :rows="8"
      :disabled="disabled"
      @validated="validated = $event"
    />
    <p v-if="isError" role="alert" class="text-feedback-error">
      {{ t(source ? 'common.saveFailed' : 'source.createFailed') }}
    </p>
    <p v-else-if="isSuccess && !isDirty" role="status">{{ t('source.saved') }}</p>
    <div class="source-form__actions">
      <slot />
      <InkButton
        :text="t(source ? 'common.save' : 'source.create')"
        theme="primary"
        native-type="submit"
        :is-loading="saving"
        :disabled="!canSave || (disabled && !saving)"
      />
    </div>
  </InkForm>
</template>

<style lang="scss" scoped src="./sourceForm.scss" />
