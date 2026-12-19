<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { InkButton, InkDialog, InkDropdown, InkLoading } from '@inkcre/ui-web'
import { reactive, useTemplateRef } from 'vue'
import { type ExtensionCardData, useExtensionPeerRuntime } from './use-extension-peer-runtime'
import { useExtensionVersionDialog } from './use-extension-version-dialog'
import { useExtensionInfoDialogs } from './use-extension-info-dialogs'
import ConfigDialog from '@/components/schemaConfigEditor/configDialog.vue'

const props = defineProps<ExtensionCardData & { peerSelectionDisabled?: boolean }>()
const emit = defineEmits<{
  updated: [extension: ExtensionCardData['extension']]
  participationChanged: []
}>()
const { t } = useI18n()

const runtime = useExtensionPeerRuntime({
  data: props,
  onParticipationChanged: () => emit('participationChanged'),
})
const picker = reactive(useExtensionVersionDialog({ data: props, runtime }))
const info = reactive(
  useExtensionInfoDialogs({
    data: props,
    runtime,
    onUpdated: (extension) => emit('updated', extension),
  })
)
const configDialog = useTemplateRef('configDialog')
function openConfig() {
  info.selectDefaultSchema()
  configDialog.value?.open()
}
</script>

<template>
  <article class="extension-card" :aria-label="extension.nickname ?? extension.name">
    <header class="extension-card__header">
      <div>
        <span class="extension-card__id">{{ extension.nickname ?? extension.name }}</span>
        <p class="extension-card__hint">{{ extension.name }}</p>
      </div>
      <div class="extension-card__actions">
        <InkButton
          v-if="runtime.setupContribution"
          :text="t('extension.setup')"
          size="sm"
          theme="primary"
          @click="runtime.openSetup"
        />
        <InkButton :text="t('extension.editConfig')" size="sm" @click="openConfig" />
        <InkButton
          :text="t('common.refresh')"
          size="sm"
          :is-loading="runtime.refreshing"
          @click="runtime.refreshCard"
        />
      </div>
    </header>
    <h3 class="extension-card__hint">{{ t('extension.usedOnPeers') }}</h3>
    <section
      v-for="{ peer, pin, status, canDisable, error, restoring, unavailable } in runtime.rows"
      :key="peer.id"
      class="extension-card__peer-row"
      :aria-label="peer.name"
    >
      <div>
        <strong>{{ peer.name }}</strong
        ><span v-if="peer.id === currentPeerId"> · {{ t('extension.currentBrowser') }}</span>
        <p class="extension-card__hint">
          {{
            pin
              ? `${runtime.distributionLabel(pin.distribution)} · ${pin.version}`
              : t('extension.notInstalled')
          }}
        </p>
        <p v-if="pin" class="extension-card__hint">{{ runtime.statusText(pin, status) }}</p>
        <p v-else-if="unavailable" class="extension-card__hint">
          {{ t('extension.unavailableOnPeer') }}
        </p>
        <p v-if="error" role="alert" class="extension-card__error">
          {{ error }}
        </p>
      </div>
      <div class="extension-card__actions">
        <InkButton
          v-if="runtime.supportedFormats(peer).length"
          :text="
            t(
              pin
                ? 'extension.changeVersion'
                : unavailable
                  ? 'extension.unavailableOnPeer'
                  : 'extension.install'
            )
          "
          size="sm"
          :disabled="!!runtime.busyPeer || peerSelectionDisabled || restoring || unavailable"
          @click="picker.openVersion(peer)"
        />
        <InkButton
          v-if="pin && (canDisable || pin.distribution)"
          :text="t(canDisable ? 'extension.disableSelected' : 'extension.enableSelected')"
          size="sm"
          :is-loading="runtime.busyPeer === peer.id || (restoring && pin.enabled)"
          :disabled="!!runtime.busyPeer || peerSelectionDisabled || restoring"
          @click="runtime.togglePeer(peer, !canDisable)"
        />
        <InkButton
          v-if="pin?.distribution"
          :text="t('extension.documentation')"
          size="sm"
          theme="subtle"
          @click="info.openDocumentation(peer, pin)"
        />
        <InkButton
          v-if="pin && !canDisable"
          :text="t('extension.removeFromPeer')"
          size="sm"
          theme="subtle"
          :disabled="!!runtime.busyPeer || restoring"
          @click="runtime.removePeer(peer)"
        />
      </div>
    </section>
    <InkDialog
      v-model="info.docsOpen"
      :title="t('extension.documentation')"
      :subtitle="info.docsPeerName"
      :show-confirm="false"
      :cancel-text="t('common.close')"
    >
      <InkLoading
        v-if="info.docsLoading"
        size="xs"
        variant="spinner"
        :label="t('common.loading')"
      />
      <p v-else-if="info.docsError" role="alert" class="extension-card__error">
        {{ info.docsError }}
      </p>
      <nav v-else-if="info.documentation.length" class="extension-card__actions">
        <a
          v-for="link in info.documentation"
          :key="link.scope"
          :href="link.entry_url"
          target="_blank"
          rel="noopener noreferrer"
          >{{ t(`extension.documentationScope.${link.scope}`) }} ↗</a
        >
      </nav>
      <p v-else class="extension-card__hint">{{ t('extension.documentationMissing') }}</p>
    </InkDialog>
    <InkDialog
      v-model="picker.versionOpen"
      :title="
        t(
          picker.selectedPeer && runtime.pins.has(picker.selectedPeer.id)
            ? 'extension.changeVersionTitle'
            : picker.selectedPeer && runtime.noPublishedDistributionForPeer(picker.selectedPeer)
              ? 'extension.unavailableOnPeer'
              : 'extension.install'
        )
      "
      :subtitle="picker.selectedPeer?.name"
      :show-confirm="false"
      :show-cancel="false"
    >
      <InkDropdown
        v-if="picker.distributionOptions.length > 1"
        v-model="picker.distributionModel"
        :label="t('extension.distribution')"
        :options="picker.distributionOptions"
        :disabled="picker.versionLoading || !!runtime.busyPeer"
        @change="picker.loadVersions"
      />
      <p v-else class="extension-card__hint">
        {{ t('extension.distribution') }}: {{ runtime.distributionLabel(picker.distributionModel) }}
      </p>
      <InkLoading
        v-if="picker.versionLoading"
        size="xs"
        variant="spinner"
        :label="t('extension.versionsLoading')"
      />
      <InkDropdown
        v-else-if="picker.versionOptions.length"
        v-model="picker.versionModel"
        :label="t('extension.version')"
        :options="picker.versionOptions"
        :error="picker.versionError"
        :disabled="!!runtime.busyPeer"
        required
      />
      <p
        v-if="
          !picker.versionLoading && runtime.publishedFormats[picker.distributionModel] === false
        "
        class="extension-card__hint"
      >
        {{
          t('extension.noPublishedDistribution', {
            distribution: runtime.distributionLabel(picker.distributionModel),
          })
        }}
      </p>
      <p
        v-if="
          !picker.versionLoading &&
          !picker.versionOptions.length &&
          runtime.knownPublishedFormats.length
        "
        class="extension-card__hint"
      >
        {{ t('extension.publishedDistributions') }}:
        {{ runtime.knownPublishedFormats.map(runtime.distributionLabel).join(', ') }}
      </p>
      <p v-if="picker.versionError" role="alert" class="extension-card__error">
        {{ picker.versionError }}
      </p>
      <p
        v-if="picker.selectedPeer && runtime.errors[picker.selectedPeer.id]"
        role="alert"
        class="extension-card__error"
      >
        {{ runtime.errors[picker.selectedPeer.id] }}
      </p>
      <template #footer
        ><InkButton
          :text="t('common.cancel')"
          :disabled="!!runtime.busyPeer"
          @click="picker.versionOpen = false" /><InkButton
          :text="t('common.save')"
          theme="primary"
          :is-loading="!!runtime.busyPeer"
          :disabled="!picker.versionModel || picker.versionLoading || !!picker.versionError"
          @click="picker.saveVersion"
      /></template>
    </InkDialog>
    <ConfigDialog
      ref="configDialog"
      :title="t('extension.editConfigTitle')"
      :config="extension.config"
      :schema="info.configSchema"
      :save="info.saveConfig"
    >
      <InkDropdown
        v-if="info.schemaOptions.length"
        v-model="info.schemaPeerId"
        :label="t('extension.configSchemaSource')"
        :options="[{ label: t('extension.jsonConfig'), value: '' }, ...info.schemaOptions]"
      />
    </ConfigDialog>
    <InkDialog
      :model-value="!!runtime.setupComponent"
      :title="t('extension.setupTitle', { name: extension.nickname ?? extension.name })"
      :show-confirm="false"
      :show-cancel="false"
      :close-on-scrim="false"
      @update:model-value="(open) => !open && runtime.closeSetup()"
      ><component
        :is="runtime.setupComponent"
        v-if="runtime.setupComponent"
        @close="runtime.closeSetup"
    /></InkDialog>
  </article>
</template>
<style lang="scss" scoped src="./extensionCard.scss" />
