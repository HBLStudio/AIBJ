import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const MAX_RELEASE_NOTES_CHARS = 2_000
export const RELEASE_NOTIFY_CHAT_ID = 'oc_a9239afd1d1c7df30522e7a924006f9e'
export const RELEASE_NOTIFY_CHAT_NAME = '报价组流程梳理'

export type ReleaseNotifySender = (
  chatId: string,
  card: Record<string, unknown>,
  uuid: string,
) => Promise<string>

export function normalizeReleaseNotes(raw: string) {
  const text = raw.replace(/^\uFEFF/, '').trim()
  if (!text) throw new Error('release_notes_required')
  if (text.length <= MAX_RELEASE_NOTES_CHARS) return text
  return `${text.slice(0, MAX_RELEASE_NOTES_CHARS - 1)}…`
}

export function releaseNotifyUuid(releaseId: string, chatId: string) {
  return createHash('sha256')
    .update(`aibj-release:${releaseId}:${chatId}`)
    .digest('hex')
    .slice(0, 40)
}

const RELEASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/

export function releaseNoticeReceiptPath(directory: string, releaseId: string) {
  const id = releaseId.trim()
  if (!RELEASE_ID_PATTERN.test(id)) throw new Error('release_id_invalid')
  return path.join(directory, `${id}.json`)
}

export type ReleaseNoticeReceipt = {
  releaseId: string
  chatId: string
  notifiedAt: string
}

export async function readReleaseNoticeReceipt(filePath: string, releaseId: string): Promise<ReleaseNoticeReceipt | null> {
  const id = releaseId.trim()
  if (!RELEASE_ID_PATTERN.test(id)) throw new Error('release_id_invalid')
  let raw: string
  try {
    raw = await readFile(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('release_notice_receipt_invalid')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('release_notice_receipt_invalid')
  const record = parsed as { releaseId?: unknown; chatId?: unknown; notifiedAt?: unknown }
  if (record.releaseId !== id) throw new Error('release_notice_receipt_invalid')
  if (typeof record.chatId !== 'string' || !record.chatId.trim()) throw new Error('release_notice_receipt_invalid')
  if (typeof record.notifiedAt !== 'string' || !record.notifiedAt.trim()) throw new Error('release_notice_receipt_invalid')
  return { releaseId: id, chatId: record.chatId, notifiedAt: record.notifiedAt }
}

export async function writeReleaseNoticeReceipt(filePath: string, receipt: ReleaseNoticeReceipt) {
  const id = receipt.releaseId.trim()
  if (!RELEASE_ID_PATTERN.test(id) || receipt.releaseId !== id) throw new Error('release_id_invalid')
  if (!receipt.chatId.trim() || !receipt.notifiedAt.trim()) throw new Error('release_notice_receipt_invalid')
  await mkdir(path.dirname(filePath), { recursive: true })
  try {
    await writeFile(filePath, `${JSON.stringify(receipt)}\n`, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return
    throw error
  }
}

export function buildReleaseNotifyCard(input: {
  releaseId: string
  notes: string
  publicBaseUrl?: string
}) {
  const notes = normalizeReleaseNotes(input.notes)
  const elements: Array<Record<string, unknown>> = [
    {
      tag: 'markdown',
      content: '公网已切到新版本，请硬刷新浏览器（Ctrl+F5）后再使用。',
    },
    {
      tag: 'markdown',
      content: `**更新内容**\n${notes}`,
    },
  ]
  const publicBaseUrl = input.publicBaseUrl?.trim().replace(/\/$/, '')
  if (publicBaseUrl) {
    elements.push({
      tag: 'button',
      element_id: 'open_aibj',
      text: { tag: 'plain_text', content: '打开系统' },
      type: 'primary_filled',
      width: 'fill',
      behaviors: [{ type: 'open_url', default_url: publicBaseUrl }],
    })
  }
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: { tag: 'plain_text', content: '尚达 PCM 已更新发布' },
      subtitle: { tag: 'plain_text', content: `版本 ${input.releaseId}` },
      template: 'green',
    },
    body: {
      direction: 'vertical',
      padding: '12px 12px 20px 12px',
      vertical_spacing: 'medium',
      elements,
    },
  }
}

export function resolveReleaseNotifyChat(input?: { chatId?: string; chatName?: string }) {
  const chatId = (input?.chatId ?? RELEASE_NOTIFY_CHAT_ID).trim()
  if (!/^oc_[0-9a-f]+$/i.test(chatId)) return null
  const chatName = (input?.chatName ?? RELEASE_NOTIFY_CHAT_NAME).trim() || RELEASE_NOTIFY_CHAT_NAME
  return { chatId, chatName }
}

export async function notifyReleaseChat(input: {
  send: ReleaseNotifySender
  releaseId: string
  notes: string
  publicBaseUrl?: string
  chatId?: string
  chatName?: string
}) {
  const releaseId = input.releaseId.trim()
  if (!releaseId) throw new Error('release_id_required')
  const notes = normalizeReleaseNotes(input.notes)
  const chat = resolveReleaseNotifyChat(input)
  if (!chat) return { sent: 0, failed: [], recipientCount: 0, chatName: '' }
  const card = buildReleaseNotifyCard({
    releaseId,
    notes,
    publicBaseUrl: input.publicBaseUrl,
  })
  try {
    await input.send(chat.chatId, card, releaseNotifyUuid(releaseId, chat.chatId))
    return { sent: 1, failed: [], recipientCount: 1, chatName: chat.chatName }
  } catch (error) {
    return {
      sent: 0,
      failed: [{
        name: chat.chatName,
        error: error instanceof Error ? error.message : String(error),
      }],
      recipientCount: 1,
      chatName: chat.chatName,
    }
  }
}
