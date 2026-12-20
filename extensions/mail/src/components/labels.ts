import { inject } from 'vue'
import { INK_I18N_KEY } from '@inkcre/ui-web'

export function useMailLabels() {
  const i18n = inject(INK_I18N_KEY, undefined)
  return (en: string, zh: string) => (i18n?.locale.value.startsWith('zh') ? zh : en)
}
