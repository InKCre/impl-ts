<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { Block, Job, JobManager, JobStatus, JobType, configStore } from '@inkcre/core'
import { InkButton, InkForm, InkInput } from '@inkcre/ui-web'
import { CanonicalMailingListSchema, parseJson, type CanonicalMailingList } from '../schema'

const manageJobType = 'extensions.mail.manage_mailing_list.v1'
const props = defineProps<{ block: number; list: CanonicalMailingList }>()
const emit = defineEmits<{ updated: [list: CanonicalMailingList] }>()
const modeHintId = useId()

const displayName = ref('')
const asNewsletter = ref(true)
const availability = ref<'loading' | 'available' | 'missing' | 'error'>('loading')
const submitting = ref(false)
const jobId = ref<number | null>(null)
const refreshing = ref(false)
const refreshError = ref(false)
const error = ref('')
const saved = ref(false)
const connection = configStore.metaConfig
let disposed = false
let poll: ReturnType<typeof setTimeout> | undefined

const sameConnection = computed(() => configStore.metaConfig === connection)
const normalizedName = computed(() => displayName.value.trim() || null)
const changed = computed(
  () =>
    normalizedName.value !== props.list.display_name ||
    asNewsletter.value !== props.list.as_newsletter
)
const busy = computed(() => submitting.value || jobId.value !== null)

watch(
  () => props.list,
  (list) => {
    displayName.value = list.display_name ?? ''
    asNewsletter.value = list.as_newsletter
  },
  { immediate: true }
)

function active(): boolean {
  return !disposed && sameConnection.value
}

async function checkAvailability(): Promise<void> {
  availability.value = 'loading'
  try {
    const types = await JobType.getAll()
    if (active()) {
      availability.value = types.some(({ id }) => id === manageJobType) ? 'available' : 'missing'
    }
  } catch {
    if (active()) availability.value = 'error'
  }
}

async function refreshJob(): Promise<void> {
  const id = jobId.value
  if (id === null || refreshing.value || !active()) return
  refreshing.value = true
  refreshError.value = false
  try {
    const job = await Job.get(id)
    if (!active()) return
    if (!job.isTerminal) {
      poll = setTimeout(() => void refreshJob(), 1000)
      return
    }
    if (job.status === JobStatus.FINISHED) {
      const block = await Block.get(props.block)
      const settings = CanonicalMailingListSchema.parse(parseJson(block.content))
      if (!active()) return
      emit('updated', settings)
      saved.value = true
    } else {
      error.value = `任务 #${id} 未能保存设置，可重试。`
    }
    jobId.value = null
  } catch {
    if (active()) refreshError.value = true
  } finally {
    refreshing.value = false
  }
}

async function save(): Promise<void> {
  if (!active() || availability.value !== 'available' || busy.value || !changed.value) return
  submitting.value = true
  saved.value = false
  error.value = ''
  try {
    const job = await JobManager.create(manageJobType, {
      block: props.block,
      display_name: normalizedName.value,
      as_newsletter: asNewsletter.value,
    })
    if (!active()) return
    jobId.value = job.id
    void refreshJob()
  } catch {
    if (active()) error.value = '无法确认保存任务已提交。'
  } finally {
    submitting.value = false
  }
}

onMounted(() => void checkAvailability())
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(poll)
})
</script>

<template>
  <p v-if="!sameConnection" role="status">信息库连接已切换，请重新打开邮件列表。</p>
  <p v-else-if="availability === 'missing'">当前部署尚未启用邮件列表管理。</p>
  <p v-else-if="availability === 'loading'" role="status">正在检查管理功能…</p>
  <div v-else-if="availability === 'error'" class="mailing-list-settings">
    <p role="alert">无法检查邮件列表管理功能。</p>
    <InkButton size="sm" @click="checkAvailability">重试检查</InkButton>
  </div>
  <InkForm
    v-else
    class="mailing-list-settings"
    layout="col"
    aria-label="管理邮件列表"
    @submit="save"
  >
    <InkInput
      v-model="displayName"
      label="显示名"
      :placeholder="list.name || list.list_id"
      :disabled="busy"
    />
    <label class="mailing-list-settings__mode">
      <input
        v-model="asNewsletter"
        type="checkbox"
        :aria-describedby="modeHintId"
        :disabled="busy"
      />
      按刊物阅读
    </label>
    <p :id="modeHintId" class="mailing-list-settings__hint">
      阅读方式适用于该列表的历史和新邮件。订阅由邮件服务管理。
    </p>
    <div class="mailing-list-settings__actions">
      <InkButton size="sm" :disabled="busy || !displayName" @click="displayName = ''">
        恢复原名
      </InkButton>
      <InkButton size="sm" theme="primary" native-type="submit" :disabled="busy || !changed">
        保存
      </InkButton>
    </div>
    <div v-if="refreshError" class="mailing-list-settings__actions">
      <p role="alert">无法刷新保存结果。</p>
      <InkButton size="sm" @click="refreshJob">重试刷新</InkButton>
    </div>
    <p v-else-if="jobId !== null" role="status">等待保存（任务 #{{ jobId }}）</p>
    <p v-else-if="submitting" role="status">正在提交…</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <p v-else-if="saved && !changed" role="status">设置已保存。</p>
  </InkForm>
</template>

<style scoped lang="scss">
.mailing-list-settings {
  display: grid;
  gap: sys-var(space, md);
  margin-block-start: sys-var(space, lg);
}
.mailing-list-settings__mode,
.mailing-list-settings__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: sys-var(space, sm);
}
.mailing-list-settings p {
  margin: 0;
}
.mailing-list-settings__hint {
  color: sys-var(color, text, subtle);
}
</style>
