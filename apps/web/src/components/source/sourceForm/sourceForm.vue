<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAsyncState } from '@vueuse/core'
import { InkInput, InkDropdown, InkForm, InkButton, InkLoading } from '@inkcre/ui-web'
import SchemaConfigEditor from '@/components/schemaConfigEditor/schemaConfigEditor.vue'
import { SourceType, Source, type SourceForm } from '@inkcre/core'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ disabled?: boolean; modelValue: Source | SourceForm }>()
const { t } = useI18n()
const {
  state: sourceTypes,
  isLoading: typesLoading,
  error: typesError,
  execute: loadTypes,
} = useAsyncState(() => SourceType.getAll(), [], {
  onError: () => undefined,
})
const typeOptions = computed(() =>
  sourceTypes.value.map((type) => ({ label: type.id, value: type.id }))
)
const currentSourceType = computed(() =>
  sourceTypes.value.find((type) => type.id === props.modelValue.type)
)
const configJson = ref('')
const validated = ref<string>()
const initial = ref({
  nickname: props.modelValue.nickname,
  type: props.modelValue.type,
  config: '',
})
watch(
  () => props.modelValue,
  (source) => {
    configJson.value = JSON.stringify(source.config, null, 2)
    initial.value = { nickname: source.nickname, type: source.type, config: configJson.value }
    validated.value = undefined
  },
  { immediate: true }
)
watch(
  currentSourceType,
  () => {
    validated.value = undefined
  },
  { flush: 'sync' }
)
const typeChanged = computed(() => props.modelValue.type !== initial.value.type)
const configChanged = computed(() => typeChanged.value || configJson.value !== initial.value.config)
const nicknameChanged = computed(() => props.modelValue.nickname !== initial.value.nickname)
const isDirty = computed(() => nicknameChanged.value || configChanged.value)
const canSave = computed(() => {
  if ('id' in props.modelValue && !configChanged.value) return nicknameChanged.value
  return (
    !typesLoading.value &&
    !typesError.value &&
    !!currentSourceType.value &&
    validated.value === configJson.value
  )
})
function readConfig(): unknown {
  if (!canSave.value) throw new Error(t('common.invalidConfig'))
  return JSON.parse(configJson.value)
}
function readChanges() {
  const { nickname, type } = props.modelValue
  return {
    ...(nicknameChanged.value && { nickname }),
    ...(typeChanged.value && { type }),
    ...(configChanged.value && { config: Source.shape.config.parse(readConfig()) }),
  }
}
defineExpose({ canSave, isDirty, readChanges, readConfig })
</script>

<template>
  <InkForm class="source-form" layout="col">
    <InkInput v-model="modelValue.nickname" :label="t('source.nickname')" :disabled="disabled" />
    <InkDropdown
      v-model="modelValue.type"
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
      v-else-if="!sourceTypes.length || (modelValue.type && !currentSourceType)"
      role="alert"
      class="text-feedback-error"
    >
      {{ t('source.typeUnavailable') }}
    </p>
    <SchemaConfigEditor
      v-model="configJson"
      :schema="currentSourceType?.config_schema"
      :label="t('source.config')"
      :placeholder="t('source.configPlaceholder')"
      :rows="8"
      :disabled="disabled"
      @validated="validated = $event"
    />
    <slot />
  </InkForm>
</template>

<style lang="scss" scoped src="./sourceForm.scss" />
