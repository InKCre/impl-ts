<script setup lang="ts">
import { computed, inject, onMounted, ref, shallowRef, watch } from 'vue'
import { InkButton, InkDropdown, InkForm, InkInput, INK_I18N_KEY } from '@inkcre/ui-web'
import {
  ExtensionModel,
  ExtensionParticipationModel,
  configStore,
  type ExtensionParticipation,
  PeerOutcomeUnknown,
  type Peer,
} from '@inkcre/core'
import {
  ConnectionError,
  readPeerConnection,
  useConnectionSetup,
} from '@inkcre/ext-dev-utils/python-setup'
import { manageExtensionOnPeer } from '@inkcre/extension-runtime-web'
import {
  extensionName,
  ensureMemosParticipation,
  generateToken,
  personalAccessToken,
  readHelpUrl,
  readSetup,
} from './setup'

const emit = defineEmits<{ close: [] }>()
const i18n = inject(INK_I18N_KEY, undefined)
const zh = computed(() => i18n?.locale.value.startsWith('zh') ?? false)
const tr = (en: string, cn: string) => (zh.value ? cn : en)
const peers = shallowRef<Peer[] | null>(null)
const selected = ref('')
let draft = ''
const savedToken = ref<string | null>(null)
const participations = shallowRef<ExtensionParticipation[]>([])
const peer = computed(() => peers.value?.find((candidate) => candidate.id === selected.value))
const enabled = computed(() =>
  participations.value.some((row) => row.peer_id === selected.value && row.enabled)
)
const options = computed(() =>
  (peers.value ?? []).map((candidate) => ({
    label: `${candidate.name} · ${candidate.application_version ? `v${candidate.application_version}` : tr('version unknown', '版本未知')}`,
    value: candidate.id,
  }))
)

type Help = { kind: 'available'; url: string } | { kind: 'loading' | 'missing' | 'unavailable' }
const help = shallowRef<Help>({ kind: 'loading' })
watch(participations, async (rows, _, onCleanup) => {
  const selection = rows.find((row) => row.peer_id === configStore.metaConfig.INKCRE_PEER_ID)
  help.value = { kind: selection ? 'loading' : 'missing' }
  if (!selection) return
  let current = true
  onCleanup(() => {
    current = false
  })
  try {
    const url = await readHelpUrl(selection)
    if (current) help.value = url ? { kind: 'available', url } : { kind: 'missing' }
  } catch {
    if (current) help.value = { kind: 'unavailable' }
  }
})

async function readParticipation() {
  participations.value = (await ExtensionParticipationModel.list()).filter(
    (row) => row.name === extensionName
  )
}

const { phase, busy, blocked, reveal, notice, run } = useConnectionSetup(
  async () => {
    if (!peer.value || !savedToken.value || !enabled.value) return null
    const { server_url } = await readPeerConnection('memos.connection.v1', peer.value.id)
    return { address: server_url, token: savedToken.value }
  },
  (cause) =>
    cause instanceof ConnectionError && cause.status === 409
      ? tr(
          'PAT saved and Memos enabled. Set this Core’s Public HTTP Base URL in Peers → Edit Config, then refresh.',
          'PAT 已保存，Memos 已启用。请在 Peer → 编辑配置中设置此 Core 的公共 HTTP 基址，再刷新。'
        )
      : tr(
          'PAT saved and Memos enabled, but its address is unavailable. Check Core and refresh.',
          'PAT 已保存，Memos 已启用，但暂时无法读取服务地址。请检查 Core 后刷新。'
        )
)
function refresh() {
  return run('read', async () => {
    try {
      const current = await readSetup()
      await readParticipation()
      savedToken.value = personalAccessToken(current.extension)
      peers.value = current.peers
      if (!selected.value && current.peers.length === 1) selected.value = current.peers[0]!.id
    } catch {
      peers.value = null
      return {
        kind: 'retry',
        error: tr(
          'Unable to read the current setup. Check your instance connection and refresh.',
          '无法读取当前配置。请检查实例连接并刷新。'
        ),
      }
    }
  })
}

function prepare() {
  const target = peer.value?.id
  if (!target) return
  return run('prepare', async () => {
    let enabling = false
    try {
      const current = await ExtensionModel.get(extensionName)
      if (!current) throw new Error('Memos is no longer installed.')
      await ensureMemosParticipation(target)
      if (!personalAccessToken(current)) {
        draft ||= generateToken()
        await manageExtensionOnPeer(target, {
          action: 'patch_config',
          extension: extensionName,
          patch: { personal_access_token: draft },
        })
      }
      enabling = true
      if (!enabled.value) {
        await manageExtensionOnPeer(target, {
          action: 'enable',
          extension: extensionName,
        })
      }
      const saved = await ExtensionModel.get(extensionName)
      savedToken.value = saved && personalAccessToken(saved)
      await readParticipation()
      draft = ''
    } catch (cause) {
      if (cause instanceof PeerOutcomeUnknown) {
        return {
          kind: 'blocked',
          error: enabling
            ? tr(
                'PAT saved. Enablement outcome is unknown; refresh before continuing.',
                'PAT 已保存，启用结果未知；请先刷新再继续。'
              )
            : tr(
                'Save outcome is unknown; refresh before continuing.',
                '保存结果未知；请先刷新再继续。'
              ),
        }
      }
      return {
        kind: 'retry',
        error: enabling
          ? tr(
              'PAT saved, but Memos could not be enabled. Check Core, then try again.',
              'PAT 已保存，但 Memos 未能启用。请检查 Core 后重试。'
            )
          : tr(
              'Connection preparation failed. Check Core and try again.',
              '连接准备失败，请检查 Core 后重试。'
            ),
      }
    }
  })
}

async function copy(value: string, kind: 'url' | 'pat') {
  notice.value = ''
  try {
    await navigator.clipboard.writeText(value)
    notice.value =
      kind === 'url'
        ? tr('Server URL copied.', '服务地址已复制。')
        : tr('PAT copied. Keep it private.', 'PAT 已复制，请妥善保管。')
  } catch {
    notice.value = tr(
      'Clipboard unavailable. Select the value and copy manually; reveal the PAT if needed.',
      '剪贴板不可用，请选中文字手动复制；需要时先显示 PAT。'
    )
  }
}

onMounted(refresh)
</script>

<template>
  <section class="memos-setup" :aria-busy="busy">
    <p>
      {{
        tr('Connect a Memos-compatible app to this instance.', '将兼容 Memos 的 App 连接到此实例。')
      }}
    </p>
    <p v-if="'error' in phase && phase.error" role="alert" class="memos-setup__error">
      {{ phase.error }}
    </p>
    <template v-if="peers">
      <p v-if="!peers.length" role="status">
        {{
          tr(
            'No online Core can manage Memos. Start Core, then refresh.',
            '没有可管理 Memos 的在线 Core。请启动 Core 后刷新。'
          )
        }}
      </p>
      <InkForm v-else layout="col" @submit="prepare">
        <InkDropdown
          v-if="peers.length > 1 || !peer"
          v-model="selected"
          :options="options"
          :label="tr('Core providing Memos', '提供 Memos 服务的 Core')"
          :disabled="busy || blocked"
          required
          @change="run('read')"
        />
        <p v-else>
          Core: {{ peer.name }} ·
          {{
            peer.application_version
              ? `v${peer.application_version}`
              : tr('version unknown', '版本未知')
          }}
        </p>
        <InkButton
          v-if="phase.kind !== 'ready'"
          native-type="submit"
          theme="primary"
          :text="tr('Prepare connection', '准备连接')"
          :disabled="!peer || blocked"
          :is-loading="busy"
        />
        <template v-else>
          <h3>{{ tr('Connection details are ready', '连接信息已准备好') }}</h3>
          <InkInput :model-value="phase.details.address" label="Server URL" readonly />
          <InkButton
            :text="tr('Copy server URL', '复制服务地址')"
            @click="copy(phase.details.address, 'url')"
          />
          <InkInput
            :model-value="phase.details.token"
            label="Personal Access Token"
            :show-password-toggle="false"
            :native-type="reveal ? 'text' : 'password'"
            readonly
            autocomplete="off"
          />
          <div class="memos-setup__actions">
            <InkButton
              :text="reveal ? tr('Hide PAT', '隐藏 PAT') : tr('Show PAT', '显示 PAT')"
              :aria-pressed="reveal"
              @click="reveal = !reveal"
            />
            <InkButton
              :text="tr('Copy PAT', '复制 PAT')"
              @click="copy(phase.details.token, 'pat')"
            />
          </div>
          <p>
            {{
              tr(
                'Paste both values into your app. Keep the PAT private.',
                '将两项信息填入 App，并妥善保管 PAT。'
              )
            }}
          </p>
        </template>
      </InkForm>
    </template>
    <p v-if="notice" role="status">{{ notice }}</p>
    <a
      v-if="help.kind === 'available'"
      :href="help.url"
      target="_blank"
      rel="noopener noreferrer"
      >{{ tr('Memos connection help', 'Memos 连接帮助') }}</a
    >
    <p v-else-if="help.kind === 'missing'">
      {{ tr('No connection guide for this version.', '此版本尚无连接指南。') }}
    </p>
    <p v-else-if="help.kind === 'unavailable'">
      {{ tr('Connection help is temporarily unavailable.', '连接帮助暂时不可用。') }}
    </p>
    <div class="memos-setup__actions">
      <InkButton :text="tr('Refresh status', '刷新状态')" :is-loading="busy" @click="refresh" />
      <InkButton :text="tr('Close', '关闭')" :disabled="busy" @click="emit('close')" />
    </div>
  </section>
</template>

<style scoped>
.memos-setup {
  display: grid;
  gap: var(--sys-space-md, 1rem);
  min-width: 0;
}
.memos-setup p {
  margin: 0;
}
.memos-setup h3 {
  margin: 0;
  font-size: var(--sys-font-title-sm-font-size);
}
.memos-setup__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sys-space-sm, 0.5rem);
}
.memos-setup__error {
  color: var(--sys-color-feedback-error);
}
</style>
