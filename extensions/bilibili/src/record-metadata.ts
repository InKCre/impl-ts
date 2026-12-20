import type { BilibiliRecord } from './schema.ts'

function durationText(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  const minutesText = String(minutes).padStart(2, '0')
  const secondsText = String(remainder).padStart(2, '0')
  return hours ? `${hours}:${minutesText}:${secondsText}` : `${minutesText}:${secondsText}`
}

export function recordMetadata(value: BilibiliRecord): string[] {
  switch (value.kind) {
    case 'video': {
      const { title, bvid, aid, duration_seconds } = value.record
      return [
        'B 站视频',
        ...(title ? [bvid || `av${aid}`] : []),
        ...(duration_seconds === undefined ? [] : [durationText(duration_seconds)]),
      ]
    }
    case 'user':
      return value.record.name ? ['B 站用户', `UID ${value.record.mid}`] : ['B 站用户']
    case 'folder': {
      const { is_private, reported_count } = value.record
      const visibility = is_private === undefined ? '可见性未知' : is_private ? '私密' : '公开'
      return [
        'B 站收藏夹',
        visibility,
        ...(reported_count === undefined ? [] : [`来源报告 ${reported_count} 条`]),
      ]
    }
    case 'membership':
      return ['B 站收藏条目']
  }
}
