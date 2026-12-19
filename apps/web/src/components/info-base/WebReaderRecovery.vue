<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { InkButton, InkLoading } from '@inkcre/ui-web'
import { asError } from '@inkcre/extension-runtime-web'
import { extensionHostConnectionReady, extensionHostRestoreState } from '@/core'
import {
  applyWebReader,
  currentReaderConnection,
  findWebReader,
  readerExtensionName,
  type ReaderOffer,
} from './web-reader-install'

const props = defineProps<{ resolver: string; count?: number }>()
const { t } = useI18n()
const name = computed(() => readerExtensionName(props.resolver))
const offer = shallowRef<ReaderOffer>()
const searching = ref(false)
const enabling = ref(false)
const lookupError = ref('')
const actionError = ref('')
const revision = ref(0)
const restoring = computed(
  () =>
    extensionHostConnectionReady.value &&
    ['idle', 'restoring'].includes(extensionHostRestoreState.value)
)
const copy = computed(() => {
  if (searching.value || restoring.value) return 'searching'
  if (!name.value) return 'unknown'
  if (!extensionHostConnectionReady.value) return 'disconnected'
  if (offer.value?.status.running) return 'unregistered'
  if (lookupError.value) return 'lookupFailed'
  return offer.value?.action?.kind ?? 'unavailable'
})
const action = computed(() => offer.value?.action)

watch(
  [name, () => props.resolver, extensionHostConnectionReady, restoring, revision],
  async ([extension, , connected, restoringNow], _, onCleanup) => {
    let active = true
    onCleanup(() => {
      active = false
    })
    searching.value = false
    offer.value = undefined
    lookupError.value = ''
    if (!extension || !connected || restoringNow) return

    const connection = currentReaderConnection()
    searching.value = true
    try {
      const result = await findWebReader(extension, connection)
      if (active && connection.owns()) {
        offer.value = result
        lookupError.value = result.lookupError ?? ''
      }
    } catch (cause) {
      if (active && connection.owns()) lookupError.value = asError(cause).message
    } finally {
      if (active) searching.value = false
    }
  },
  { immediate: true }
)

watch(
  () => props.resolver,
  () => {
    actionError.value = ''
  }
)

async function enable(): Promise<void> {
  const selected = offer.value
  if (!selected?.action || enabling.value) return
  const resolver = props.resolver
  const connection = currentReaderConnection()
  enabling.value = true
  actionError.value = ''
  try {
    const resolved = await applyWebReader(resolver, selected, connection)
    if (resolved) return
  } catch (cause) {
    if (props.resolver === resolver && connection.owns()) actionError.value = asError(cause).message
  } finally {
    enabling.value = false
  }
  if (props.resolver === resolver && connection.owns()) revision.value++
}
</script>

<template>
  <section class="web-reader-recovery" :class="{ 'web-reader-recovery--notice': count }">
    <InkLoading v-if="copy === 'searching'" :label="t('infoBase.webReader.searching')" />
    <template v-else>
      <div v-if="count" class="web-reader-recovery__summary">
        <strong>{{ name }}</strong>
        <span>{{ t('infoBase.webReader.affected', count) }}</span>
      </div>
      <div v-if="!count || !action">
        <h4>{{ t(`infoBase.webReader.${copy}.title`) }}</h4>
        <p>{{ t(`infoBase.webReader.${copy}.description`, { resolver }) }}</p>
      </div>
      <div v-if="action" class="web-reader-recovery__release">
        <span v-if="!count">{{ name }} · v{{ action.release.version }}</span>
        <span v-else>v{{ action.release.version }}</span>
        <a :href="action.release.label" target="_blank" rel="noopener noreferrer" @click.stop>{{
          action.release.label.replace(/^https?:\/\//, '')
        }}</a>
      </div>
      <p v-if="lookupError || actionError" class="web-reader-recovery__error" role="alert">
        {{ actionError || lookupError }}
      </p>
      <InkButton
        v-if="action"
        theme="primary"
        :size="count ? 'sm' : 'md'"
        :text="
          enabling
            ? t('infoBase.webReader.enabling')
            : t(`infoBase.webReader.action.${action.kind}`)
        "
        :is-loading="enabling"
        :disabled="enabling"
        @click.stop="enable"
      />
      <InkButton
        v-else-if="lookupError"
        theme="subtle"
        :size="count ? 'sm' : 'md'"
        :text="t('infoBase.webReader.action.search')"
        @click.stop="revision++"
      />
    </template>
  </section>
</template>

<style scoped lang="scss">
.web-reader-recovery {
  display: grid;
  justify-items: start;
  width: min(100%, 38rem);
  gap: sys-var(space, sm);
  line-height: 1.5;
  overflow-wrap: anywhere;

  &--notice {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    width: 100%;
    box-sizing: border-box;
    padding: sys-var(space, sm) sys-var(space, md);
    gap: sys-var(space, sm) sys-var(space, md);
    @include apply-font(body-sm);

    & + & {
      border-top: 1px solid sys-var(color, border, subtle);
    }

    .web-reader-recovery__release {
      display: flex;
      flex-wrap: wrap;
      gap: 0 sys-var(space, sm);
    }
  }

  &__summary {
    display: flex;
    flex-wrap: wrap;
    gap: 0 sys-var(space, sm);
    margin-inline-end: auto;
    color: sys-var(color, text, subtle);
    strong {
      color: sys-var(color, text, base);
    }
  }

  h4,
  p {
    margin: 0;
  }

  h4 {
    color: sys-var(color, text, base);
  }

  &__release {
    display: grid;
    color: sys-var(color, text, subtle);
    @include apply-font(body-sm);

    a {
      color: inherit;
    }
  }

  &__error {
    color: sys-var(color, text, base);
  }
}
</style>
