<script setup lang="ts">
import { computed } from 'vue'
import { readerExtensionName } from './web-reader-install'
import WebReaderRecovery from './WebReaderRecovery.vue'

const props = defineProps<{ resolvers: string[] }>()

// Installation applies to an extension, even when its blocks use different resolvers.
const groups = computed(() => {
  const readers = new Map<string, { resolver: string; count: number }>()
  for (const resolver of props.resolvers) {
    const name = readerExtensionName(resolver)
    if (!name) continue
    const group = readers.get(name)
    if (group) group.count++
    else readers.set(name, { resolver, count: 1 })
  }
  return readers
})
</script>

<template>
  <div v-if="groups.size" class="web-reader-notices">
    <WebReaderRecovery
      v-for="[name, group] in groups"
      :key="name"
      :resolver="group.resolver"
      :count="group.count"
    />
  </div>
</template>

<style scoped lang="scss">
.web-reader-notices {
  flex: none;
  max-height: 30vh;
  overflow-y: auto;
  background: sys-var(color, surface, subtle);
  border-bottom: 1px solid sys-var(color, border, subtle);
}
</style>
