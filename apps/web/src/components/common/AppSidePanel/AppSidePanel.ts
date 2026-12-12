export const appSidePanelProps = {
  expanded: Boolean,
  ready: { type: Boolean, default: true },
} as const

export const appSidePanelEmits = {
  'update:expanded': (_value: boolean) => true,
} as const
