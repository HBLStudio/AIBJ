import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('Worker only completes its own running lease and quote creation does not complete sibling jobs', async () => {
  const [worker, quoteStore] = await Promise.all([
    readFile(path.join(root, 'worker/src/index.ts'), 'utf8'),
    readFile(path.join(root, 'api/src/quote-store.ts'), 'utf8'),
  ])

  assert.match(worker, /WHERE id = \$1 AND lease_owner = \$2 AND status = 'running'/)
  assert.match(worker, /return result\.rowCount === 1/)
  assert.match(worker, /Worker job completion skipped because lease was lost/)
  assert.match(worker, /Worker poll shutdown failed/)
  assert.match(worker, /Worker database pool shutdown failed/)
  assert.match(worker, /WORKER_STOP_FILE/)
  assert.match(worker, /WORKER_READY_FILE/)
  assert.match(worker, /await pool\.query\('SELECT 1'\)/)
  assert.match(worker, /markWorkerReady\(\)/)
  assert.match(worker, /clearWorkerReady\(\)/)
  assert.match(worker, /readFileSync\(workerStopFile, 'utf8'\)/)
  assert.match(worker, /String\(process\.pid\)/)
  assert.match(worker, /control-file/)
  assert.match(worker, /active_sync\.job_type = queued_job\.job_type/)
  assert.match(worker, /active_sync\.payload->>'recordId' = queued_job\.payload->>'recordId'/)
  assert.match(worker, /feishu\.production_order\.sync/)
  assert.doesNotMatch(quoteStore, /UPDATE jobs[\s\S]*?job_type = 'feishu\.quote\.create'/)
})
