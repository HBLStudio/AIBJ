import '../shared/load-env.js'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sendInteractiveChatMessage } from '../api/src/feishu-notifications.js'
import { loadConfig } from '../shared/config.js'
import {
  RELEASE_NOTIFY_CHAT_ID,
  normalizeReleaseNotes,
  notifyReleaseChat,
  readReleaseNoticeReceipt,
  releaseNoticeReceiptPath,
  writeReleaseNoticeReceipt,
} from './release-notify.js'

const usage = 'usage: npm.cmd run notify:release -- --release-id <id> (--notes <text> | --notes-file <path>) [--dry-run]'

function optionValue(args: string[], option: string) {
  const indexes = args.flatMap((argument, index) => argument === option ? [index] : [])
  if (indexes.length > 1) throw new Error(`${option}_repeated; ${usage}`)
  const index = indexes[0] ?? -1
  if (index === -1) return undefined
  const value = args[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${option}_value_required; ${usage}`)
  return value
}

function optionCount(args: string[], option: string) {
  return args.filter((argument) => argument === option).length
}

const args = process.argv.slice(2)
const knownValueOptions = new Set(['--release-id', '--notes', '--notes-file'])
const knownFlags = new Set(['--dry-run'])
for (let index = 0; index < args.length; index += 1) {
  const argument = args[index]!
  if (knownValueOptions.has(argument)) {
    index += 1
    continue
  }
  if (knownFlags.has(argument)) continue
  throw new Error(`unknown_option:${argument}; ${usage}`)
}

const dryRunCount = optionCount(args, '--dry-run')
if (dryRunCount > 1) throw new Error(`dry_run_repeated; ${usage}`)
const dryRun = dryRunCount === 1
const releaseId = optionValue(args, '--release-id')
const notesArg = optionValue(args, '--notes')
const notesFile = optionValue(args, '--notes-file')
if (!releaseId) throw new Error(`release_id_required; ${usage}`)
if (notesArg && notesFile) throw new Error(`notes_and_notes_file_exclusive; ${usage}`)
if (!notesArg && !notesFile) throw new Error(`notes_or_notes_file_required; ${usage}`)

const notes = notesFile
  ? normalizeReleaseNotes(await readFile(path.resolve(notesFile), 'utf8'))
  : normalizeReleaseNotes(notesArg ?? '')

const receiptPath = releaseNoticeReceiptPath(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../deploy/release-notices'),
  releaseId,
)
const existingReceipt = await readReleaseNoticeReceipt(receiptPath, releaseId)
if (existingReceipt) {
  process.stdout.write(`Already notified 1/1 recipients of release ${releaseId}\n`)
  process.exit(0)
}

const config = loadConfig()
if (!dryRun && (!config.FEISHU_APP_ID || !config.FEISHU_APP_SECRET)) {
  throw new Error('FEISHU_APP_ID and FEISHU_APP_SECRET are required to send release notices.')
}

const result = await notifyReleaseChat({
  send: dryRun
    ? async () => 'dry-run'
    : async (chatId, card, uuid) => sendInteractiveChatMessage(config, chatId, card, uuid),
  releaseId,
  notes,
  publicBaseUrl: config.PUBLIC_BASE_URL,
})
if (!dryRun && result.sent === 1 && result.failed.length === 0) {
  try {
    await writeReleaseNoticeReceipt(receiptPath, {
      releaseId,
      chatId: RELEASE_NOTIFY_CHAT_ID,
      notifiedAt: new Date().toISOString(),
    })
  } catch (error) {
    process.stderr.write(`Release notice was sent, but the local receipt was not saved. Do not retry: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
if (result.recipientCount === 0) {
  process.stderr.write('Release notify chat is not configured; skipped Feishu notice.\n')
  process.exitCode = 1
} else {
  const mode = dryRun ? 'Dry-run would notify' : 'Notified'
  process.stdout.write(`${mode} ${result.sent}/${result.recipientCount} recipients of release ${releaseId}\n`)
  for (const failure of result.failed) {
    process.stderr.write(`Failed: ${failure.name} (${failure.error})\n`)
  }
  if (result.failed.length > 0) process.exitCode = 1
}
