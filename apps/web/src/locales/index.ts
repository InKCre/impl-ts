import { createI18n } from 'vue-i18n'
import { locales as uiLocales } from '@inkcre/ui-web/locales'
import en from './messages/en.json'
import zhCN from './messages/zh-CN.json'

export const SUPPORT_LOCALES = ['en', 'zh-CN'] as const
export type SupportLocale = (typeof SUPPORT_LOCALES)[number]

const STORAGE_KEY = 'inkcre-locale'

export const LOCALE_NAMES: Record<SupportLocale, string> = {
  en: 'English',
  'zh-CN': '简体中文',
}

function getInitialLocale(): SupportLocale {
  const saved = localStorage.getItem(STORAGE_KEY)
  if (saved && SUPPORT_LOCALES.includes(saved as SupportLocale)) {
    return saved as SupportLocale
  }

  const browserLang = navigator.language

  if (SUPPORT_LOCALES.includes(browserLang as SupportLocale)) {
    return browserLang as SupportLocale
  }

  const langCode = browserLang.split('-')[0]
  if (langCode === 'zh') {
    return 'zh-CN'
  }

  return 'en'
}

const initialLocale = getInitialLocale()
const i18n = createI18n({
  legacy: false,
  locale: initialLocale,
  fallbackLocale: 'en',
  messages: {
    en: { ...en, ui: uiLocales.en },
    'zh-CN': { ...zhCN, ui: uiLocales['zh-CN'] },
  },
})

export function setLocale(locale: SupportLocale) {
  i18n.global.locale.value = locale
  localStorage.setItem(STORAGE_KEY, locale)
  document.documentElement.lang = locale
}

document.documentElement.lang = initialLocale

export default i18n
