import type { TelegramAttachment } from './schema'

type Translate = (en: string, zh: string) => string

const names = new Map<string, [string, string]>([
  ['photo', ['Photo', '照片']],
  ['animation', ['Animation', '动画']],
  ['audio', ['Audio', '音频']],
  ['document', ['Document', '文件']],
  ['sticker', ['Sticker', '贴纸']],
  ['video', ['Video', '视频']],
  ['video_note', ['Video message', '视频消息']],
  ['voice', ['Voice message', '语音消息']],
])

export function mediaKind(kind: string, tr: Translate): string {
  const label = names.get(kind)
  return label ? tr(...label) : kind
}

export function attachmentName(attachment: TelegramAttachment, tr: Translate): string {
  return (
    attachment.filename || attachment.title || attachment.emoji || mediaKind(attachment.kind, tr)
  )
}
