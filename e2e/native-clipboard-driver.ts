import fs from 'node:fs/promises'
import path from 'node:path'

export type NativeClient = 'microsoft' | 'wps'
export type NativeCell = { value: unknown; text: string; hasFormula: boolean; format: string }
type NativeResult = { id: string; ok: boolean; error?: string; data?: NativeCell[][]; clipboard?: { formats: string[]; plain: string; html: string } }
const root = process.env.NATIVE_CLIPBOARD_ROOT || path.resolve('outputs/production-cell-round4')

export async function nativeClipboard(client: NativeClient, action: string, range = '') {
  const directory = path.join(root, 'native-' + client)
  const id = action + '-' + Date.now() + '-' + Math.random().toString(16).slice(2)
  const temporary = path.join(directory, 'command.next.json')
  await fs.writeFile(temporary, JSON.stringify({ id, action, range }), 'utf8')
  for (let attempt = 0; ; attempt++) {
    try { await fs.rename(temporary, path.join(directory, 'command.json')); break }
    catch (error) {
      if (attempt >= 30 || !['EPERM', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
  }
  const deadline = Date.now() + 12_000
  while (Date.now() < deadline) {
    let result: NativeResult | undefined
    try { result = JSON.parse((await fs.readFile(path.join(directory, 'result.json'), 'utf8')).replace(/^\uFEFF/, '')) as NativeResult } catch { /* The native host replaces the result file. */ }
    if (result?.id === id) {
      if (!result.ok) throw new Error(client + ': ' + result.error)
      return result
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(client + ': native clipboard host did not answer ' + action)
}

export async function nativeEvidence(client: NativeClient, name: string, value: unknown) {
  await fs.writeFile(path.join(root, 'native-' + client, name + '.json'), JSON.stringify(value, null, 2), 'utf8')
}
