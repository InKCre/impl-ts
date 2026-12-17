<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { InkButton, InkDialog } from '@inkcre/ui-web'
import SchemaConfigEditor from './schemaConfigEditor.vue'
import { parseConfig } from './parse-config'

const props = defineProps<{
  title: string
  config: Record<string, unknown>
  schema?: Record<string, unknown>
  save: (config: Record<string, unknown>) => Promise<void>
}>()
const { t } = useI18n()
const visible = ref(false)
const text = ref('')
const validated = ref<string>()
const saving = ref(false)
const error = ref('')
const valid = computed(() => validated.value === text.value)

function open() {
  text.value = JSON.stringify(props.config, null, 2)
  validated.value = undefined
  error.value = ''
  visible.value = true
}
defineExpose({ open })

async function submit() {
  if (saving.value || !valid.value) return
  saving.value = true
  error.value = ''
  try {
    const config = parseConfig(text.value)
    if (!config) throw new Error(t('common.invalidConfig'))
    await props.save(config)
    visible.value = false
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : t('common.saveFailed')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <InkDialog v-model="visible" :title="title" :is-loading="saving">
    <slot />
    <SchemaConfigEditor
      v-model="text"
      :schema="schema"
      :label="title"
      :disabled="saving"
      @validated="validated = $event"
    />
    <p v-if="error" role="alert" class="text-feedback-error">{{ error }}</p>
    <template #footer>
      <InkButton :text="t('common.cancel')" @click="visible = false" />
      <InkButton
        :text="t('common.save')"
        theme="primary"
        :is-loading="saving"
        :disabled="!valid"
        @click="submit"
      />
    </template>
  </InkDialog>
</template>
