import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  MAX_RELEASE_NOTES_CHARS,
  RELEASE_NOTIFY_CHAT_ID,
  RELEASE_NOTIFY_CHAT_NAME,
  buildReleaseNotifyCard,
  normalizeReleaseNotes,
  notifyReleaseChat,
  readReleaseNoticeReceipt,
  releaseNoticeReceiptPath,
  releaseNotifyUuid,
  resolveReleaseNotifyChat,
  writeReleaseNoticeReceipt,
} from './release-notify.js'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))

test('normalizeReleaseNotes rejects empty text and truncates long notes', () => {
  assert.throws(() => normalizeReleaseNotes('  \n  '), /release_notes_required/)
  assert.throws(() => normalizeReleaseNotes('\uFEFF'), /release_notes_required/)
  assert.equal(normalizeReleaseNotes('  报价同步支持K金  '), '报价同步支持K金')
  const long = '甲'.repeat(MAX_RELEASE_NOTES_CHARS + 20)
  const truncated = normalizeReleaseNotes(long)
  assert.equal(truncated.length, MAX_RELEASE_NOTES_CHARS)
  assert.equal(truncated.endsWith('…'), true)
  assert.equal(truncated.startsWith('甲'), true)
})

test('release notify card includes version, notes, hard-refresh, and optional open button', () => {
  const card = buildReleaseNotifyCard({
    releaseId: '20260921-113100017',
    notes: '同步报价支持K金组。',
    publicBaseUrl: 'https://mongo.u622068.nyat.app:19092/',
  })
  assert.equal(card.header.title.content, '尚达 PCM 已更新发布')
  assert.equal(card.header.subtitle.content, '版本 20260921-113100017')
  assert.equal(card.header.template, 'green')
  const markdown = card.body.elements.filter((item) => item.tag === 'markdown')
  assert.equal(markdown.some((item) => String(item.content).includes('Ctrl+F5')), true)
  assert.equal(markdown.some((item) => String(item.content).includes('同步报价支持K金组。')), true)
  const button = card.body.elements.find((item) => item.tag === 'button')
  assert.ok(button)
  const behaviors = button.behaviors as Array<{ default_url?: string }>
  assert.equal(behaviors[0]?.default_url, 'https://mongo.u622068.nyat.app:19092')
})

test('release notify card omits open button when public URL is missing', () => {
  const card = buildReleaseNotifyCard({ releaseId: 'r1', notes: '修复排空' })
  assert.equal(card.body.elements.some((item) => item.tag === 'button'), false)
})

test('release notify uuid stays within Feishu 50-char limit and ignores note wording', () => {
  const first = releaseNotifyUuid('20260921-113100017', RELEASE_NOTIFY_CHAT_ID)
  const second = releaseNotifyUuid('20260921-113100017', 'oc_otherchat')
  const changedRelease = releaseNotifyUuid('20260921-113100018', RELEASE_NOTIFY_CHAT_ID)
  assert.equal(first.length, 40)
  assert.match(first, /^[0-9a-f]+$/)
  assert.equal(first, releaseNotifyUuid('20260921-113100017', RELEASE_NOTIFY_CHAT_ID))
  assert.notEqual(first, second)
  assert.notEqual(first, changedRelease)
})

test('resolveReleaseNotifyChat defaults to the quotation process group', () => {
  assert.equal(RELEASE_NOTIFY_CHAT_NAME, '报价组流程梳理')
  assert.match(RELEASE_NOTIFY_CHAT_ID, /^oc_[0-9a-f]+$/i)
  assert.deepEqual(resolveReleaseNotifyChat(), {
    chatId: RELEASE_NOTIFY_CHAT_ID,
    chatName: '报价组流程梳理',
  })
  assert.equal(resolveReleaseNotifyChat({ chatId: 'on_user' }), null)
  assert.equal(resolveReleaseNotifyChat({ chatId: '  ' }), null)
})

test('notifyReleaseChat sends once to the group and reports send failure', async () => {
  const sent: Array<{ chatId: string; uuid: string }> = []
  const ok = await notifyReleaseChat({
    send: async (chatId, _card, uuid) => {
      sent.push({ chatId, uuid })
      return 'om_1'
    },
    releaseId: '20260921-113100017',
    notes: '同步报价支持K金',
    publicBaseUrl: 'https://example.test',
  })
  assert.equal(ok.recipientCount, 1)
  assert.equal(ok.sent, 1)
  assert.equal(ok.chatName, '报价组流程梳理')
  assert.deepEqual(ok.failed, [])
  assert.deepEqual(sent, [{
    chatId: RELEASE_NOTIFY_CHAT_ID,
    uuid: releaseNotifyUuid('20260921-113100017', RELEASE_NOTIFY_CHAT_ID),
  }])

  const failed = await notifyReleaseChat({
    send: async () => {
      throw new Error('bot_not_in_chat')
    },
    releaseId: '20260921-113100017',
    notes: '同步报价支持K金',
  })
  assert.equal(failed.recipientCount, 1)
  assert.equal(failed.sent, 0)
  assert.deepEqual(failed.failed, [{ name: '报价组流程梳理', error: 'bot_not_in_chat' }])
})

test('notifyReleaseChat reports zero recipients without sending when chat id is invalid', async () => {
  let sendCount = 0
  const result = await notifyReleaseChat({
    send: async () => {
      sendCount += 1
      return 'om'
    },
    releaseId: 'r1',
    notes: '内容',
    chatId: 'not-a-chat',
  })
  assert.deepEqual(result, { sent: 0, failed: [], recipientCount: 0, chatName: '' })
  assert.equal(sendCount, 0)
})

test('release notice receipt blocks a second send for the same release', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-release-notice-'))
  try {
    const receiptPath = releaseNoticeReceiptPath(directory, '20260922-173224123')
    assert.equal(await readReleaseNoticeReceipt(receiptPath, '20260922-173224123'), null)
    await writeReleaseNoticeReceipt(receiptPath, {
      releaseId: '20260922-173224123',
      chatId: RELEASE_NOTIFY_CHAT_ID,
      notifiedAt: '2026-09-22T09:43:00.000Z',
    })
    await writeReleaseNoticeReceipt(receiptPath, {
      releaseId: '20260922-173224123',
      chatId: RELEASE_NOTIFY_CHAT_ID,
      notifiedAt: '2026-09-22T09:50:00.000Z',
    })
    assert.deepEqual(await readReleaseNoticeReceipt(receiptPath, '20260922-173224123'), {
      releaseId: '20260922-173224123',
      chatId: RELEASE_NOTIFY_CHAT_ID,
      notifiedAt: '2026-09-22T09:43:00.000Z',
    })
    assert.throws(() => releaseNoticeReceiptPath(directory, '../state'), /release_id_invalid/)
    await writeReleaseNoticeReceipt(path.join(directory, 'broken.json'), {
      releaseId: 'broken',
      chatId: RELEASE_NOTIFY_CHAT_ID,
      notifiedAt: '2026-09-22T09:43:00.000Z',
    })
    await writeFile(path.join(directory, 'broken.json'), '{', 'utf8')
    await assert.rejects(readReleaseNoticeReceipt(path.join(directory, 'broken.json'), 'broken'), /release_notice_receipt_invalid/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('notify-release CLI sends one Feishu card to the group and does not print ids', async () => {
  const source = await readFile(path.join(scriptDir, 'notify-release.ts'), 'utf8')
  assert.match(source, /sendInteractiveChatMessage/)
  const sendCall = source.indexOf('await notifyReleaseChat')
  assert.ok(sendCall > source.indexOf('const existingReceipt = await readReleaseNoticeReceipt'))
  assert.ok(sendCall > source.indexOf('Already notified 1/1 recipients of release'))
  assert.match(source, /if \(!dryRun && result\.sent === 1 && result\.failed\.length === 0\)/)
  assert.match(source, /writeReleaseNoticeReceipt/)
  assert.match(source, /Do not retry/)
  assert.match(source, /notes_and_notes_file_exclusive/)
  assert.match(source, /notes_or_notes_file_required/)
  assert.match(source, /Release notify chat is not configured/)
  assert.match(source, /recipients of release/)
  assert.match(source, /Failed: \$\{failure\.name\}/)
  assert.doesNotMatch(source, /createDbPool/)
  assert.doesNotMatch(source, /DATABASE_URL/)
  assert.doesNotMatch(source, /open_id/)
  assert.doesNotMatch(source, /union_id/)
  assert.doesNotMatch(source, /console\.(?:info|log|error).*chatId/)
  assert.doesNotMatch(source, /process\.std(?:out|err)\.write.*(?:unionId|chatId)/)
})
