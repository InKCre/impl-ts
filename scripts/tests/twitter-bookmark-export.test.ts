import assert from 'node:assert/strict'
import test from 'node:test'
import '../../extensions/twitter/tests/author.test.ts'
import { parseBookmarkExport } from '../../extensions/twitter/src/bookmark-export.ts'

const id = '1987654321098765432'
const quoteId = '1987654321098765433'
const replyId = '1987654321098765434'
const authorId = '1012345678901234567'
const mediaId = '1987654321098765435'
const createdAt = 'Sat Nov 01 01:00:00 +0000 2025'
const legacy = {
  id_str: id,
  user_id_str: authorId,
  full_text: 'A &amp; B',
  created_at: createdAt,
}
const row = {
  id,
  created_at: createdAt,
  full_text: 'A &amp; B',
  bookmarked: true,
  user_id: authorId,
  screen_name: 'author',
  name: 'Post author',
  metadata: { rest_id: id, legacy },
}

void test('accepts a metadata row without typename when the string identifiers agree', () => {
  const result = parseBookmarkExport(JSON.stringify([row, row]))
  assert.deepEqual(result.bookmarkIds, [id])
  assert.equal(result.rowCount, 2)
  assert.deepEqual(result.issues, [])
  assert.equal(result.posts[0]?.createdAt, '2025-11-01T01:00:00Z')
  assert.equal(result.posts[0]?.authorId, authorId)
  assert.equal(result.posts[0]?.text?.text, 'A & B')
  assert.equal('users' in result, false)
  assert.equal(JSON.stringify(result).includes('Post author'), false)
})

void test('uses a nested author UID without capturing a profile or reporting missing details', () => {
  const metadata = {
    rest_id: id,
    legacy: { ...legacy, user_id_str: undefined },
    core: {
      user_results: {
        result: {
          rest_id: authorId,
          core: { name: 'Author', screen_name: 'writer' },
          profile_bio: { description: 'private biography' },
        },
      },
    },
  }
  const result = parseBookmarkExport(JSON.stringify([{ id, bookmarked: true, metadata }]))
  assert.equal(result.posts[0]?.authorId, authorId)
  assert.deepEqual(result.issues, [])
  assert.doesNotMatch(JSON.stringify(result), /Author|writer|private biography/)
})

void test('keeps known context and media while preferring long post text', () => {
  const withContext = {
    ...row,
    metadata: {
      __typename: 'TweetWithVisibilityResults',
      tweet: {
        ...row.metadata,
        __typename: 'Tweet',
        legacy: {
          ...legacy,
          quoted_status_id_str: quoteId,
          in_reply_to_status_id_str: replyId,
          favorite_count: 9,
          extended_entities: {
            media: [
              {
                id_str: mediaId,
                type: 'video',
                media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/example.jpg',
                video_info: {
                  variants: [
                    {
                      url: 'https://video.twimg.com/ext_tw_video/example.mp4',
                      content_type: 'video/mp4',
                      bitrate: 123,
                    },
                  ],
                },
              },
            ],
          },
        },
        twe_private_fields: { updated_at: Date.UTC(2025, 10, 3) },
        quoted_status_result: { result: { __typename: 'TweetUnavailable' } },
        note_tweet: { note_tweet_results: { result: { text: 'Complete long text' } } },
      },
    },
  }
  const result = parseBookmarkExport(JSON.stringify([withContext]))
  const post = result.posts[0]
  assert.deepEqual(result.bookmarkIds, [id])
  assert.deepEqual(result.issues, [{ row: 1, kind: 'context', reason: 'unavailable' }])
  assert.equal(post?.quote?.postId, quoteId)
  assert.equal(post?.replyTo?.postId, replyId)
  assert.equal(post?.text?.text, 'Complete long text')
  assert.equal(post?.counts?.likes, 9)
  assert.equal(post?.countsObservedAt?.likes, '2025-11-03T00:00:00.000Z')
  assert.deepEqual(post?.mediaIds, [mediaId])
  assert.equal(result.media[0]?.video?.variants[0]?.bitrate, 123)
})

void test('rejects non-bookmarks and conflicting identities with redacted errors', () => {
  assert.throws(() => parseBookmarkExport('private bookmark text'), /Choose a valid Bookmarks/)
  assert.throws(() => parseBookmarkExport('{}'), /Choose a Bookmarks JSON export/)
  const result = parseBookmarkExport(
    JSON.stringify([
      { ...row, bookmarked: false },
      { ...row, id: Number(id) },
      { ...row, metadata: undefined },
      { ...row, metadata: { ...row.metadata, rest_id: quoteId } },
      {
        ...row,
        metadata: {
          ...row.metadata,
          __typename: 'Tweet',
          legacy: { ...legacy, id_str: quoteId },
        },
      },
    ])
  )
  assert.equal(result.bookmarkIds.length, 0)
  assert.deepEqual(result.issues, [
    { row: 1, kind: 'bookmark', reason: 'invalid' },
    { row: 2, kind: 'bookmark', reason: 'invalid' },
    { row: 3, kind: 'bookmark', reason: 'missing' },
    { row: 4, kind: 'bookmark', reason: 'invalid' },
    { row: 5, kind: 'bookmark', reason: 'invalid' },
  ])
})

void test('retains the metadata actually supplied for an article, cover and external card', () => {
  const result = parseBookmarkExport(
    JSON.stringify([
      {
        ...row,
        metadata: {
          ...row.metadata,
          article: {
            article_results: {
              result: {
                rest_id: quoteId,
                title: 'Article title',
                preview_text: 'Article excerpt',
                cover_media: {
                  media_id: mediaId,
                  media_info: {
                    original_img_url: 'https://pbs.twimg.com/media/example.jpg',
                    original_img_width: 320,
                  },
                },
              },
            },
          },
          card: {
            legacy: {
              name: 'prefix:summary',
              url: 'https://t.co/example',
              binding_values: [{ key: 'title', value: { string_value: 'Link title' } }],
            },
          },
        },
      },
    ])
  )
  const post = result.posts[0]
  assert.equal(post?.article?.id, quoteId)
  assert.equal(post?.article?.preview, 'Article excerpt')
  assert.equal(post?.article?.coverMediaId, mediaId)
  assert.equal(post?.article?.blocks, undefined)
  assert.equal(result.media[0]?.id, mediaId)
  assert.equal(result.media[0]?.width, 320)
  assert.equal(post?.card?.type, 'summary')
  assert.equal(post?.card?.title, 'Link title')
})
