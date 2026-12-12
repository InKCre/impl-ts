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
const formData = computed(() => parseConfig(props.modelValue))
const modeError = ref(false)

watch(
  () => props.schema,
  () => {
    modeError.value = false
    mode.value = visualSchema.value && formData.value ? 'visual' : 'json'
  },
  { immediate: true }
)

function updateJson(text: string) {
  modeError.value = false
  emit('update:modelValue', text)
}
function onVisualValidation(result: FormValidation) {
  emit('validation', {
    text: props.modelValue,
    status: result.status,
    valid: result.valid,
    messages: [...result.rootErrors, ...Object.values(result.errors).flat()],
  })
}
function selectMode(value: string) {
  if (value === mode.value) return
  if (value === 'visual' && !formData.value) {
    modeError.value = true
    return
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
      v-if="mode === 'visual' && visualSchema && formData"
      :schema="visualSchema"
      :form-data="formData"
      :embedded="true"
      :disabled="disabled"
      @update:form-data="updateJson(JSON.stringify($event, null, 2))"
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
