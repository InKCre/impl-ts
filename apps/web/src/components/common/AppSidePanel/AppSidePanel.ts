import { makeBooleanProp } from '@/utils/vue-props'

export const appSidePanelProps = {
  expanded: makeBooleanProp(false),
  ready: makeBooleanProp(true),
} as const

export const appSidePanelEmits = {
  'update:expanded': (_value: boolean) => true,
} as const
