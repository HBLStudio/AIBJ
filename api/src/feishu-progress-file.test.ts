import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { uploadProgressFile, sendProgressFile } from './feishu-progress-file.js'

test('Excel file uses the file API and sends exactly one file message to a union identity or group', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'progress-file-test', FEISHU_APP_SECRET: 'test-only' })
  const messages: Array<{ url: URL; body: Record<string, unknown> }> = []
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/tenant_access_token/internal')) return new Response(JSON.stringify({ code: 0, tenant_access_token: 'test-only-token', expire: 7200 }))
    if (url.pathname.endsWith('/files')) {
      const form = options?.body as FormData
      assert.equal(form.get('file_type'), 'xls')
      assert.equal(form.get('file_name'), '生产进度提醒.xlsx')
      assert.ok(form.get('file') instanceof Blob)
      return new Response(JSON.stringify({ code: 0, data: { file_key: 'file_mock' } }))
    }
    messages.push({ url, body: JSON.parse(String(options?.body)) })
    return new Response(JSON.stringify({ code: 0, data: { message_id: 'message_mock' } }))
  }
  const key = await uploadProgressFile(config, '生产进度提醒.xlsx', Buffer.from('excel-test'))
  assert.equal(key, 'file_mock')
  for (const type of ['union_id', 'chat_id'] as const) await sendProgressFile(config, type, type === 'union_id' ? 'on_example' : 'oc_example', key, 'aibj-ppr-example')
  assert.equal(messages.length, 2)
  assert.deepEqual(messages.map(message => message.url.searchParams.get('receive_id_type')), ['union_id', 'chat_id'])
  for (const message of messages) {
    assert.equal(message.body.msg_type, 'file')
    assert.equal(message.body.uuid, 'aibj-ppr-example')
    assert.deepEqual(JSON.parse(String(message.body.content)), { file_key: 'file_mock' })
  }
})
