import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runCaddyHealthResilienceDrill } from './caddy-health-resilience-drill.mjs'

test('health drill rejects rendered or partial configurations before launching any proxy', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'aibj-health-guard-'))
  try {
    const file = path.join(directory, 'template.txt')
    for (const source of ['http://127.0.0.1:8780 { reverse_proxy 127.0.0.1:8791 }', '{{SITE_ADDRESS}} { reverse_proxy 127.0.0.1:{{API_PORT}} }']) {
      await writeFile(file, source)
      await assert.rejects(runCaddyHealthResilienceDrill(path.join(directory, 'must-not-launch.exe'), file), /Drill requires an unrendered template/)
    }
  } finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(tmpdir()))
    assert.ok(path.basename(directory).startsWith('aibj-health-guard-'))
    await rm(directory, { recursive: true, force: true })
  }
})
