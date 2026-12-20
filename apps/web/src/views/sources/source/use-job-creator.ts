import { computed, reactive, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMutation, useQueryClient } from '@tanstack/vue-query'
import { CronForm, SOURCE_COLLECT_JOB_TYPE } from '@inkcre/core'
import { type Collection, sourceCrons, useStartCollection } from '../../../queries/sources.ts'

type Draft =
  | ({ kind: 'job'; validated?: string } & Collection)
  | { kind: 'schedule'; schedule: string }

const defaultSchedule = '0 * * * *'

export function useJobCreator(
  source: number,
  blocked: Ref<boolean>,
  onCreated: (id: number) => void
) {
  const { t } = useI18n()
  const client = useQueryClient()
  const draft = ref<Draft | null>(null)
  const job = useStartCollection(source)
  const schedule = useMutation({
    mutationFn: (schedule: string) =>
      CronForm.parse({
        schedule,
        job_type: SOURCE_COLLECT_JOB_TYPE,
        job_parameters: { source },
      }).create(),
    onSuccess: () => {
      void client.invalidateQueries(sourceCrons(source))
    },
  })
  const saving = computed(() => job.isPending.value || schedule.isPending.value)
  const error = computed(() => {
    if (job.isError.value) return t('source.runFailed')
    if (schedule.isError.value) return t('source.scheduleFailed')
    return ''
  })
  const dirty = computed(() => {
    const form = draft.value
    if (!form) return false
    return form.kind === 'job' ? form.config !== '{}' : form.schedule !== defaultSchedule
  })
  const canSubmit = computed(() => {
    const form = draft.value
    if (!form || blocked.value || saving.value) return false
    return form.kind === 'schedule' || form.validated === form.config
  })

  function open(kind: Draft['kind']) {
    job.reset()
    schedule.reset()
    draft.value =
      kind === 'job'
        ? { kind, intent: 'ordinary', config: '{}' }
        : { kind, schedule: defaultSchedule }
  }

  function close() {
    if (saving.value || (dirty.value && !window.confirm(t('source.discardChanges')))) return
    draft.value = null
  }

  function submit() {
    const form = draft.value
    if (!form || !canSubmit.value) return
    if (form.kind === 'job') {
      job.mutate(form, {
        onSuccess: (created) => {
          draft.value = null
          onCreated(created.id)
        },
      })
    } else {
      schedule.mutate(form.schedule, {
        onSuccess: () => {
          draft.value = null
        },
      })
    }
  }

  return reactive({ draft, error, saving, dirty, canSubmit, open, close, submit })
}
