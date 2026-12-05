import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isSafeSameOriginPath,
  normalizeSafeHttpUrl,
  safeExternalHttpUrl,
  safeHttpHref,
  safeLegacyRecordHref,
} from './safe-url.js'

test('normalizeSafeHttpUrl accepts http/https URLs and bare domains while rejecting unsafe schemes', () => {
  assert.equal(normalizeSafeHttpUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1')
  assert.equal(normalizeSafeHttpUrl('http://127.0.0.1:8780/test'), 'http://127.0.0.1:8780/test')
  assert.equal(normalizeSafeHttpUrl('example.com/item'), 'https://example.com/item')
  assert.equal(normalizeSafeHttpUrl('  sub.example.cn/p  '), 'https://sub.example.cn/p')

  // Reject dangerous or non-http(s) schemes, including schemeless-slash tricks
  assert.equal(normalizeSafeHttpUrl('javascript:alert(1)'), null)
  assert.equal(normalizeSafeHttpUrl('javascript:123'), null)
  assert.equal(normalizeSafeHttpUrl('JAVASCRIPT:void(0)'), null)
  assert.equal(normalizeSafeHttpUrl('data:text/html,<script>alert(1)</script>'), null)
  assert.equal(normalizeSafeHttpUrl('vbscript:msgbox(1)'), null)
  assert.equal(normalizeSafeHttpUrl('file:///etc/passwd'), null)
  assert.equal(normalizeSafeHttpUrl('ftp://example.com/file'), null)
  assert.equal(normalizeSafeHttpUrl('//evil.example/path'), null)
  assert.equal(normalizeSafeHttpUrl('/relative/path'), null)
  assert.equal(normalizeSafeHttpUrl('纯文本备注'), null)
  assert.equal(normalizeSafeHttpUrl('https://example.com/\r\ninjected'), null)
  assert.equal(normalizeSafeHttpUrl('https://example.com/has space'), null)
})

test('safeHttpHref mirrors safe http/https filtering and handles nullish values', () => {
  assert.equal(safeHttpHref(null), null)
  assert.equal(safeHttpHref(undefined), null)
  assert.equal(safeHttpHref('javascript:123'), null)
  assert.equal(safeHttpHref('example.com'), 'https://example.com')
  assert.equal(safeHttpHref('https://aibj.example/x'), 'https://aibj.example/x')
})

test('isSafeSameOriginPath blocks protocol-relative, backslash, and control-char redirects', () => {
  assert.equal(isSafeSameOriginPath('/quotes?status=pending'), true)
  assert.equal(isSafeSameOriginPath('/'), true)
  assert.equal(isSafeSameOriginPath('//evil.example'), false)
  assert.equal(isSafeSameOriginPath('/\\evil.example'), false)
  assert.equal(isSafeSameOriginPath('/quotes\r\nSet-Cookie: a=1'), false)
  assert.equal(isSafeSameOriginPath('https://evil.example/'), false)
  assert.equal(isSafeSameOriginPath('javascript:alert(1)'), false)
  assert.equal(isSafeSameOriginPath(null), false)
})

test('safeLegacyRecordHref permits same-origin paths and explicit http(s) URLs only', () => {
  assert.equal(safeLegacyRecordHref('/legacy-record/quote/123'), '/legacy-record/quote/123')
  assert.equal(safeLegacyRecordHref('https://www.u622068.nyat.app:43428/detail/1'), 'https://www.u622068.nyat.app:43428/detail/1')
  assert.equal(safeLegacyRecordHref('javascript:alert(1)'), null)
  assert.equal(safeLegacyRecordHref('data:text/html,hi'), null)
  assert.equal(safeLegacyRecordHref('//evil.example/x'), null)
  assert.equal(safeLegacyRecordHref('/\\evil.example/x'), null)
})

test('safeExternalHttpUrl requires explicit http or https scheme', () => {
  assert.equal(safeExternalHttpUrl('https://open.feishu.cn/app'), 'https://open.feishu.cn/app')
  assert.equal(safeExternalHttpUrl('http://127.0.0.1:8780/path'), 'http://127.0.0.1:8780/path')
  assert.equal(safeExternalHttpUrl('javascript:alert(1)'), null)
  assert.equal(safeExternalHttpUrl('data:text/html,test'), null)
  assert.equal(safeExternalHttpUrl('/quotes/1'), null)
})
