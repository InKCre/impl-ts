import type { BrowserPage } from '@inkcre/core'
import { z } from 'zod'
import { responseData } from './normalize.ts'
import { nativeId, safeWebUrl, videoUrl, type Video } from './schema.ts'
import { apiOrigin, readJson } from './site-api.ts'

const videoID = /^BV[0-9A-Za-z]{10}$/
const subtitleDomain = /(?:^|\.)(?:hdslb\.com|bilibili\.com|bilivideo\.com)$/
const partSchema = z.object({
  page: z.number().int().positive(),
  cid: z.unknown().transform(nativeId),
})
const videoDetailSchema = z.object({
  aid: z.unknown().transform(nativeId),
  bvid: z.string().regex(videoID),
  pages: z.array(partSchema).min(1),
})
const trackSchema = z.object({
  lan: z.string().regex(/^[a-zA-Z0-9-]+$/),
  lan_doc: z.string().optional(),
  subtitle_url: z.string(),
})
const playerSchema = z.object({
  subtitle: z.object({ subtitles: z.array(trackSchema) }).nullish(),
})
const captionSchema = z.object({
  body: z.array(z.object({ from: z.number().nonnegative(), content: z.string() })),
})
type Part = z.infer<typeof partSchema>
type Track = z.infer<typeof trackSchema>
type Caption = z.infer<typeof captionSchema>['body']

export interface SubtitleOriginal {
  aid: string
  identity: string
  content: string
}

export function videoParts(value: unknown, video: Video) {
  const detail = videoDetailSchema.parse(responseData(value))
  if (
    detail.aid !== video.aid ||
    (video.bvid && detail.bvid !== video.bvid) ||
    new Set(detail.pages.map((part) => part.page)).size !== detail.pages.length ||
    new Set(detail.pages.map((part) => part.cid)).size !== detail.pages.length
  )
    throw new Error('B 站返回了不匹配的分 P 资料。')
  return detail
}

export function isPlayerResponse(url: string, video: Video, cid: string): boolean {
  const request = new URL(url)
  const requestedBvid = request.searchParams.get('bvid')
  const requestedAid = request.searchParams.get('aid')
  return (
    request.origin === apiOrigin &&
    ['/x/player/wbi/v2', '/x/player/v2'].includes(request.pathname) &&
    request.searchParams.get('cid') === cid &&
    (requestedBvid !== null || requestedAid !== null) &&
    (requestedBvid === null || requestedBvid === video.bvid) &&
    (requestedAid === null || requestedAid === video.aid)
  )
}

function cueTime(seconds: number): string {
  const elapsed = Math.round(seconds * 1000)
  const hour = Math.floor(elapsed / 3_600_000)
  const minute = Math.floor(elapsed / 60_000) % 60
  const second = Math.floor(elapsed / 1000) % 60
  const clock = [hour, minute, second].map((value) => String(value).padStart(2, '0')).join(':')
  return clock + '.' + String(elapsed % 1000).padStart(3, '0')
}

export function subtitleOriginal(
  video: Video,
  part: number,
  track: Pick<Track, 'lan' | 'lan_doc'>,
  body: Caption
): SubtitleOriginal | null {
  const cues = body
    .filter((cue) => cue.content.trim())
    .map((cue) => '[' + cueTime(cue.from) + '] ' + cue.content.trim())
  if (cues.length === 0) return null
  const identity = ['B 站视频字幕', videoUrl(video) + '/?p=' + part, '字幕语言 ' + track.lan].join(
    '\n'
  )
  const content =
    [
      identity,
      track.lan_doc && '字幕名称 ' + track.lan_doc,
      video.title && '视频 ' + video.title,
      '字幕来源 B 站播放器（' + (track.lan.startsWith('ai-') ? '站点自动生成' : '原站提供') + '）',
    ]
      .filter(Boolean)
      .join('\n') +
    '\n\n' +
    cues.join('\n')
  return { aid: video.aid, identity, content }
}

async function readTracks(page: BrowserPage, video: Video, part: Part, signal: AbortSignal) {
  const address = videoUrl(video) + '/?p=' + part.page + '&autoplay=0'
  const [player, navigation] = await Promise.allSettled([
    page.waitForResponse((response) => isPlayerResponse(response.url(), video, part.cid), {
      signal,
      timeout: 12_000,
    }),
    page.goto(address, { waitUntil: 'domcontentloaded', timeout: 15_000 }),
  ])
  signal.throwIfAborted()
  if (player.status === 'rejected' || navigation.status === 'rejected' || !player.value.ok())
    throw new Error('B 站页面未返回可读取的播放器资料。')
  const metadata = playerSchema.parse(responseData(await player.value.json()))
  return metadata.subtitle?.subtitles ?? []
}

function subtitleAddress(value: string): string {
  const candidate = safeWebUrl(value.startsWith('//') ? 'https:' + value : value)
  if (!candidate) throw new Error('B 站字幕地址无效。')
  const url = new URL(candidate)
  if (url.protocol !== 'https:' || !subtitleDomain.test(url.hostname))
    throw new Error('B 站字幕地址不属于允许的站点。')
  return url.href
}

export async function readSubtitles(
  page: BrowserPage,
  video: Video,
  signal: AbortSignal
): Promise<{ originals: SubtitleOriginal[]; failures: number }> {
  signal.throwIfAborted()
  const detail = videoParts(
    await readJson(page, '/x/web-interface/view', { aid: video.aid }),
    video
  )
  const canonical = { ...video, bvid: detail.bvid }
  const originals = new Map<string, SubtitleOriginal>()
  let failures = 0
  for (const part of detail.pages) {
    signal.throwIfAborted()
    try {
      const tracks = await readTracks(page, canonical, part, signal)
      for (const track of tracks) {
        signal.throwIfAborted()
        try {
          const data = await page.evaluate(async (address) => {
            const response = await fetch(address, {
              credentials: 'omit',
              redirect: 'error',
              signal: AbortSignal.timeout(8_000),
            })
            if (!response.ok) throw new Error('B 站字幕文件读取失败。')
            return response.json() as Promise<unknown>
          }, subtitleAddress(track.subtitle_url))
          const original = subtitleOriginal(
            canonical,
            part.page,
            track,
            captionSchema.parse(data).body
          )
          if (original && !originals.has(original.identity))
            originals.set(original.identity, original)
        } catch {
          signal.throwIfAborted()
          failures++
        }
      }
    } catch {
      signal.throwIfAborted()
      failures++
    }
  }
  return { originals: [...originals.values()], failures }
}
