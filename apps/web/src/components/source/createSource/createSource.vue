<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { InkButton, InkPopup } from '@inkcre/ui-web'
import SourceForm from '../sourceForm/sourceForm.vue'
import { useI18n } from 'vue-i18n'

const emit = defineEmits<{ create: [id: number] }>()
const { t } = useI18n()
const editor = useTemplateRef('editor')
const open = ref(false)
function onCreated(id: number) {
  open.value = false
  emit('create', id)
}
function canDiscard() {
  return (
    !editor.value?.saving && (!editor.value?.isDirty || window.confirm(t('source.discardChanges')))
  )
}
function onClose() {
  if (canDiscard()) open.value = false
}
onBeforeRouteLeave(canDiscard)
</script>

<template>
  <InkButton :text="t('source.create')" theme="primary" @click="open = true" />
  <InkPopup
    :open="open"
    position="center"
    :aria-label="t('source.create')"
    :close-on-scrim="!editor?.saving"
    :close-on-escape="!editor?.saving"
    @update:open="onClose"
  >
    <div class="create-source">
      <h2>{{ t('source.create') }}</h2>
      <SourceForm v-if="open" ref="editor" @created="onCreated">
        <InkButton
          :text="t('common.cancel')"
          theme="subtle"
          :disabled="editor?.saving"
          @click="onClose"
        />
      </SourceForm>
    </div>
  </InkPopup>
</template>

<style lang="scss" scoped src="./createSource.scss" />
