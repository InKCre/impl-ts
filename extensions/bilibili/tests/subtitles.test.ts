import assert from 'node:assert/strict'
import test from 'node:test'
import type { BrowserPage } from '@inkcre/core'
import { isPlayerResponse, readSubtitles, videoParts } from '../src/subtitles.ts'

const video = { aid: '1234', bvid: 'BV1234567890', title: '课程片段' }
const envelope = (data: unknown) => ({ code: 0, data })
const videoResponse = envelope({
  aid: 1234,
  bvid: video.bvid,
  pages: [
    { page: 1, cid: 101 },
    { page: 2, cid: 102 },
  ],
  ugc_season: { episodes: Array.from({ length: 200 }) },
})

void test('parts belong to the selected video and exclude series recommendations', () => {
  assert.deepEqual(videoParts(videoResponse, video).pages, [
    { page: 1, cid: '101' },
    { page: 2, cid: '102' },
  ])
  assert.throws(() => videoParts(videoResponse, { ...video, aid: '1111' }), /不匹配/)
  assert.throws(
    () =>
      videoParts(
        envelope({
          ...videoResponse.data,
          pages: [
            { page: 1, cid: 101 },
            { page: 2, cid: 101 },
          ],
        }),
        video
      ),
    /不匹配/
  )
})

void test('uses the page response for the exact video and part on the site API', () => {
  const request = 'https://api.bilibili.com/x/player/wbi/v2?aid=1234&cid=101'
  assert.equal(isPlayerResponse(request, video, '101'), true)
  assert.equal(isPlayerResponse(request, video, '102'), false)
  assert.equal(isPlayerResponse(request, { aid: '1235' }, '101'), false)
  assert.equal(
    isPlayerResponse(request.replace('api.bilibili.com', 'example.com'), video, '101'),
    false
  )
})

void test('visits each actual part once and retains only a stable source link in text', async () => {
  const visits: string[] = []
  const reads: string[] = []
  const cdn = 'https://aisubtitle.hdslb.com/s.json?temporary=token'
  const browser = {
    evaluate: async (_fn: unknown, url: string) => {
      reads.push(url)
      return url.includes('/view') ? videoResponse : { body: [{ from: 1.204, content: '正文' }] }
    },
    waitForResponse: async (match: (response: { url(): string }) => boolean) => {
      const part = visits.length + 1
      assert.ok(match({ url: () => 'https://api.bilibili.com/x/player/v2?aid=1234&cid=10' + part }))
      return {
        ok: () => true,
        json: async () =>
          envelope({
            subtitle: {
              subtitles:
                part === 1
                  ? [
                      { lan: 'ai-zh', lan_doc: '中文', subtitle_url: cdn },
                      { lan: 'en', subtitle_url: 'https://untrusted.example/caption.json' },
                    ]
                  : [],
            },
          }),
      }
    },
    goto: async (url: string) => visits.push(url),
  } as unknown as BrowserPage
  const result = await readSubtitles(browser, video, new AbortController().signal)
  assert.deepEqual(
    visits.map((url) => new URL(url).searchParams.get('p')),
    ['1', '2']
  )
  assert.deepEqual(reads, ['https://api.bilibili.com/x/web-interface/view?aid=1234', cdn])
  assert.equal(result.failures, 1)
  assert.equal(result.originals.length, 1)
  const saved = result.originals[0]!
  assert.match(saved.content, /BV1234567890\/\?p=1/)
  assert.match(saved.content, /\[00:00:01.204\] 正文/)
  assert.match(saved.content, /字幕语言 ai-zh/)
  assert.doesNotMatch(saved.content, /hdslb|temporary|token/)
})
