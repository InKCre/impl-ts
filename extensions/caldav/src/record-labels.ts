import type { CalendarDate, DAVContent } from './content'
import { useText } from './locale'

const statuses: Record<string, [string, string]> = {
  COMPLETED: ['Completed', '已完成'],
  'NEEDS-ACTION': ['Not completed', '未完成'],
  'IN-PROCESS': ['In progress', '进行中'],
  CANCELLED: ['Cancelled', '已取消'],
  CONFIRMED: ['Confirmed', '已确认'],
  TENTATIVE: ['Tentative', '暂定'],
}

export function useDAVLabels() {
  const tr = useText()
  return {
    status(value: string) {
      const label = Object.prototype.hasOwnProperty.call(statuses, value)
        ? statuses[value]
        : undefined
      return label ? tr(...label) : value
    },
    displayDate(value: CalendarDate) {
      const zone = value.zone === 'floating' ? tr('No time zone', '未指定时区') : value.zone
      const date = value.value.replace(/( \d{2}:\d{2}):00$/, '$1')
      return [date, zone].filter(Boolean).join(' · ')
    },
    kind(content: DAVContent) {
      if (content.kind === 'contact') return tr('Contact', '联系人')
      if (content.kind === 'calendar') {
        return content.items[0]?.kind === 'vtodo' ? tr('Task', '任务') : tr('Event', '日程')
      }
      if (content.kind === 'collection') {
        if (content.tag === 'VADDRESSBOOK') return tr('Address book', '通讯录')
        if (content.tag === 'VCALENDAR') {
          return content.components === 'VTODO'
            ? tr('Task list', '任务列表')
            : tr('Calendar', '日历')
        }
        return tr('DAV account', 'DAV 账户')
      }
      return tr('DAV record', 'DAV 记录')
    },
  }
}
