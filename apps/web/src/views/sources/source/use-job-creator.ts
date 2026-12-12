import { computed, reactive, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { CronForm, JobManager, type Cron, type Job } from '@inkcre/core'
import type { JsonEditorValidation } from '@inkcre/ui-web'

type Draft =
  | {
      kind: 'job'
      intent: 'ordinary' | 'backfill'
      config: string
      validation?: JsonEditorValidation
    }
  | { kind: 'schedule'; schedule: string }

const defaultSchedule = '0 * * * *'

export function useJobCreator(options: {
  sourceId: Ref<number>
  jobs: Ref<Job[]>
  crons: Ref<Cron[]>
  blocked: Ref<boolean>
  onCreated: (job: Job) => unknown
}) {
  const { t } = useI18n()
  const draft = ref<Draft | null>(null)
  const error = ref('')
  const saving = ref(false)
  const dirty = computed(() => {
    const form = draft.value
    if (!form) return false
    return form.kind === 'job' ? form.config !== '{}' : form.schedule !== defaultSchedule
  })
  const canSubmit = computed(() => {
    const form = draft.value
    if (!form || options.blocked.value || saving.value) return false
    return (
      form.kind === 'schedule' || (form.config.trim() !== '' && form.validation?.valid !== false)
    )
  })

  function open(kind: Draft['kind']) {
    error.value = ''
    draft.value =
      kind === 'job'
        ? { kind, intent: 'ordinary', config: '{}' }
        : { kind, schedule: defaultSchedule }
  }

  function close() {
    if (saving.value || (dirty.value && !window.confirm(t('source.discardChanges')))) return
    draft.value = null
  }

  async function submit(): Promise<void> {
    const form = draft.value
    if (!form || !canSubmit.value) return
    saving.value = true
    error.value = ''
    const source = options.sourceId.value
    let job: Job | undefined
    try {
      if (form.kind === 'job') {
        job = await JobManager.create(
          form.intent === 'ordinary' ? 'core.source.collect.v1' : 'core.source.backfill.v1',
          { source, config: JSON.parse(form.config) }
        )
        options.jobs.value = [job, ...options.jobs.value]
      } else {
        const cron = await new CronForm({
          schedule: form.schedule,
          enabled: true,
          job_type: 'core.source.collect.v1',
          job_parameters: { source },
          job_timeout_seconds: null,
        }).create()
        options.crons.value = [...options.crons.value, cron]
      }
      draft.value = null
    } catch {
      error.value = t(form.kind === 'job' ? 'source.runFailed' : 'source.scheduleFailed')
      return
    } finally {
      saving.value = false
    }
    if (job) await options.onCreated(job)
  }

  return reactive({ draft, error, saving, dirty, canSubmit, open, close, submit })
}
