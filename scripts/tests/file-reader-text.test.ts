import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileText } from '../../apps/web/src/components/info-base/resolvers/file-content.ts'

void test('generic file previews preserve Unicode and treat markup as plain text', () => {
  const text = '<p>文件 😉</p>\n'
  const bytes = new TextEncoder().encode(text)
  assert.deepEqual(readFileText(bytes), { text, truncated: false, encoding: 'utf-8' })
  assert.deepEqual(readFileText(bytes, 5), { text: '<p>', truncated: true, encoding: 'utf-8' })
})

void test('generic file previews recognize BOM-marked UTF-16 and reject binary content', () => {
  assert.deepEqual(readFileText(Uint8Array.of(0xff, 0xfe, 0x87, 0x65)), {
    text: '文',
    truncated: false,
    encoding: 'utf-16le',
  })
  assert.equal(readFileText(Uint8Array.of(0x41, 0, 0x42)), null)
  assert.equal(readFileText(Uint8Array.of(0xff, 0x41)), null)
})
