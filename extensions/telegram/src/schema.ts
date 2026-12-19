import { z } from 'zod'

const optionalString = z.string().nullable().default(null)
const optionalDimension = z.number().int().nonnegative().nullable().default(null)

export const telegramAttachmentSchema = z.strictObject({
  kind: z.enum([
    'photo',
    'animation',
    'audio',
    'document',
    'sticker',
    'video',
    'video_note',
    'voice',
  ]),
  file_id: z.string().min(1),
  file_unique_id: z.string().min(1),
  filename: optionalString,
  mime_type: optionalString,
  file_size: optionalDimension,
  width: optionalDimension,
  height: optionalDimension,
  duration: optionalDimension,
  title: optionalString,
  performer: optionalString,
  emoji: optionalString,
})

export const legacyMessageSchema = z.object({
  message_id: z.number().int(),
  date: z.iso.datetime({ offset: true, local: true }),
  text: optionalString,
  caption: optionalString,
  reply_to_message_id: z.number().int().nullable().default(null),
  has_media: z.boolean().default(false),
  media_type: optionalString,
})

export type TelegramAttachment = z.infer<typeof telegramAttachmentSchema>
export type LegacyTelegramMessage = z.infer<typeof legacyMessageSchema>

export interface SolvedTelegramAttachment {
  root: TelegramAttachment
  contentId: number | null
  caption: { body: string; text: string; format: 'html' | 'text' } | null
}
