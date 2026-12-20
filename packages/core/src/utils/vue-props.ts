import { computed, ref, watch, type PropType } from 'vue'

export const unknownProp = null as unknown as PropType<unknown>

export const numericProp = [Number, String]

export const truthProp = {
  type: Boolean,
  default: true as const,
}

export const makeRequiredProp = <T>(type: T) => ({
  type,
  required: true as const,
})

export const makeArrayProp = <T>(defaultVal: T[] = []) => ({
  type: Array as PropType<T[]>,
  default: () => defaultVal,
})

export const makeBooleanProp = <T>(defaultVal: T) => ({
  type: Boolean,
  default: defaultVal,
})

export const makeNumberProp = <T>(defaultVal: T) => ({
  type: Number,
  default: defaultVal,
})

export const makeNumericProp = <T>(defaultVal: T) => ({
  type: numericProp,
  default: defaultVal,
})

export const makeStringProp = <T>(defaultVal?: T) => ({
  type: String as unknown as PropType<T>,
  default: defaultVal,
})

export const makeObjectProp = <T>(defaultVal: T) => ({
  type: Object as PropType<T>,
  default: () => defaultVal,
})

export function useOptionalVModel<T>(options: {
  props: Record<string, unknown>
  emit: (event: `update:${string}`, value: T) => void
  modelName: string
  defaultValue?: T
}) {
  const { props, emit, modelName, defaultValue } = options

  const inner = ref<T>(
    props[modelName] !== undefined ? (props[modelName] as T) : (defaultValue as T)
  )

  watch(
    () => props[modelName],
    (val) => (inner.value = val)
  )

  return computed<T>({
    get() {
      return inner.value
    },
    set(val: T) {
      inner.value = val
      emit(`update:${modelName}`, val)
    },
  })
}

export type XOR<A, B> = (A & { [K in keyof B]?: never }) | (B & { [K in keyof A]?: never })
