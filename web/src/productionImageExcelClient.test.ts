import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { EXCEL_IMPORT_PARSE_TIMEOUT_MS } from '../../shared/upload-limits'

class FakeWorker {
  static instances: FakeWorker[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: (() => void) | null = null
  messages: unknown[] = []
  terminated = false
  constructor() { FakeWorker.instances.push(this) }
  postMessage(message: unknown) { this.messages.push(message) }
  terminate() { this.terminated = true }
  respond(value: unknown) { this.onmessage?.({ data: value } as MessageEvent) }
}

async function client() {
  const implementation = await import('./productionImageExcelClient').catch(() => null)
  assert.ok(implementation?.createProductionImageExcelClient, '缺少可取消且有超时保护的Excel解析会话')
  return implementation.createProductionImageExcelClient()
}

function mockWorker(context: TestContext) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: FakeWorker })
  context.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'Worker', descriptor)
    else Reflect.deleteProperty(globalThis, 'Worker')
  })
}

test('worker session transfers workbook then sends only exact sheet and region; closes without saving', async (context) => {
  mockWorker(context)
  const session = await client()
  const ready = session.open(new File(['zip'], '图片.xlsx'))
  await new Promise((resolve) => setImmediate(resolve))
  const worker = FakeWorker.instances.at(-1)!
  assert.equal(worker.messages.length, 1)
  worker.respond({ ok: true, result: ['表甲', '表乙'] })
  assert.deepEqual(await ready, ['表甲', '表乙'])
  const result = session.readRegion('表乙', 'B2:C4')
  assert.deepEqual(worker.messages.at(-1), { type: 'read', sheet: '表乙', region: 'B2:C4' })
  worker.respond({ ok: true, result: { cells: [['']], images: [], imageMode: 'replace' } })
  assert.equal((await result).imageMode, 'replace')
  session.close()
  assert.equal(worker.terminated, true)
})

test('cancellation aborts a pending parse and ignores late responses', async (context) => {
  mockWorker(context)
  const session = await client()
  const pending = session.open(new File(['zip'], '图片.xlsx'))
  const rejected = assert.rejects(pending, /取消|关闭/)
  session.close()
  await rejected
  assert.equal(FakeWorker.instances.at(-1)?.terminated, true)
})

test('timeout terminates the parser and requires selecting the file again', async (context) => {
  mockWorker(context)
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const session = await client()
  const pending = session.open(new File(['zip'], '图片.xlsx'))
  const rejected = assert.rejects(pending, /超时/)
  context.mock.timers.tick(EXCEL_IMPORT_PARSE_TIMEOUT_MS)
  await rejected
  assert.equal(FakeWorker.instances.at(-1)?.terminated, true)
  await assert.rejects(() => session.readRegion('表乙', 'A1'), /重新选择|关闭/)
})

test('worker parse errors are readable and do not prevent retrying a corrected region', async (context) => {
  mockWorker(context)
  const session = await client()
  const pending = session.readRegion('表乙', 'A0')
  FakeWorker.instances.at(-1)!.respond({ ok: false, error: '区域格式无效' })
  await assert.rejects(pending, /区域格式无效/)
  const retry = session.readRegion('表乙', 'A1')
  FakeWorker.instances.at(-1)!.respond({ ok: true, result: { cells: [['']], images: [] } })
  assert.deepEqual((await retry).cells, [['']])
  session.close()
})
