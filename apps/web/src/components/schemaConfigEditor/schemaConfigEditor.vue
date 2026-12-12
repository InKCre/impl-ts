<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { parseConfig } from './parse-config'
import {
  InkAutoForm,
  InkJsonEditor,
  InkTabs,
  canRenderJsonSchema,
  type FormValidation,
  type JsonEditorValidation,
  type JSONSchema,
} from '@inkcre/ui-web'

const props = defineProps<{
  modelValue: string
  schema?: Record<string, unknown>
  label: string
  disabled?: boolean
  placeholder?: string
}>()
const emit = defineEmits<{
  'update:modelValue': [value: string]
  validation: [result: JsonEditorValidation]
}>()
const { t } = useI18n()
const visualSchema = computed<JSONSchema | null>(() =>
  canRenderJsonSchema(props.schema) ? props.schema : null
)
const tabs = computed(() => [
  { value: 'visual', label: t('common.visual') },
  { value: 'json', label: t('common.json') },
])
const mode = ref<'visual' | 'json'>('json')
const formData = ref<Record<string, unknown>>({})
const modeError = ref(false)
let lastEmitted = ''

watch(
  () => props.schema,
  () => {
    modeError.value = false
    const object = parseConfig(props.modelValue)
    formData.value = object ?? {}
    mode.value = visualSchema.value && object ? 'visual' : 'json'
  },
  { immediate: true }
)
watch(
  () => props.modelValue,
  (text) => {
    if (text === lastEmitted) return
    const object = parseConfig(text)
    if (object) formData.value = object
  }
)

function updateVisual(value: Record<string, unknown>) {
  formData.value = value
  lastEmitted = JSON.stringify(value, null, 2)
  emit('update:modelValue', lastEmitted)
}
function updateJson(text: string) {
  modeError.value = false
  lastEmitted = text
  emit('update:modelValue', text)
}
function onVisualValidation(result: FormValidation) {
  const text = JSON.stringify(formData.value, null, 2)
  emit('validation', {
    text,
    status: result.status,
    valid: result.valid,
    messages: [...result.rootErrors, ...Object.values(result.errors).flat()],
  })
}
function selectMode(value: string) {
  if (value === mode.value) return
  if (value === 'visual') {
    const object = parseConfig(props.modelValue)
    if (!visualSchema.value || !object) {
      modeError.value = true
      return
    }
    formData.value = object
  }
  modeError.value = false
  emit('validation', { text: props.modelValue, status: 'pending', valid: false, messages: [] })
  mode.value = value === 'visual' ? 'visual' : 'json'
}
</script>

<template>
  <div class="schema-config-editor">
    <InkTabs
      v-if="visualSchema"
      :model-value="mode"
      :tabs="tabs"
      :label="label"
      @update:model-value="selectMode"
    />
    <p v-if="modeError" role="alert" class="schema-config-editor__error">
      {{ t('common.fixJsonBeforeForm') }}
    </p>
    <InkAutoForm
      v-if="mode === 'visual' && visualSchema"
      :schema="visualSchema"
      :form-data="formData"
      :embedded="true"
      :disabled="disabled"
      @update:form-data="updateVisual"
      @validation="onVisualValidation"
    />
    <InkJsonEditor
      v-else
      :model-value="modelValue"
      :schema="schema"
      :label="label"
      :placeholder="placeholder"
      :rows="8"
      :disabled="disabled"
      @update:model-value="updateJson"
      @validation="emit('validation', $event)"
    />
  </div>
</template>

<style lang="scss" scoped>
.schema-config-editor {
  display: flex;
  flex-direction: column;
  gap: sys-var(space, md);
  min-width: 0;

  :deep(.ink-tabs) {
    padding-inline: sys-var(space, sm);
  }
}

.schema-config-editor__error {
  margin: 0;
  color: sys-var(color, feedback, error);
}
</style>
