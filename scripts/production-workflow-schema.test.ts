import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import test from 'node:test'
import { PRODUCTION_WORKFLOW_STATUSES } from '../shared/production-order-workflow.js'

async function workflowConstraints() {
  const directory = new URL('../db/migrations/', import.meta.url)
  const names = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()
  const constraints: Array<{ name: string; statuses: string[] }> = []
  for (const name of names) {
    const sql = await readFile(new URL(name, directory), 'utf8')
    const pattern = /ADD\s+CONSTRAINT\s+production_orders_workflow_status_check\s+CHECK\s*\(\s*workflow_status\s+IN\s*\(([\s\S]*?)\)\s*\)/gi
    for (const match of sql.matchAll(pattern)) {
      constraints.push({ name, statuses: [...match[1]!.matchAll(/'([^']+)'/g)].map((value) => value[1]!) })
    }
  }
  assert.ok(constraints.length > 0, 'production workflow constraint must exist')
  return constraints
}

test('latest production constraint permits every current workflow status', async () => {
  const latest = (await workflowConstraints()).at(-1)!
  for (const status of PRODUCTION_WORKFLOW_STATUSES) {
    assert.ok(latest.statuses.includes(status), latest.name + ' rejects workflow status ' + status)
  }
})

test('forward production constraint preserves all previously permitted statuses', async () => {
  const constraints = await workflowConstraints()
  const latest = constraints.at(-1)!
  const historical = new Set(constraints.flatMap((constraint) => constraint.statuses))
  for (const status of historical) {
    assert.ok(latest.statuses.includes(status), latest.name + ' drops legacy workflow status ' + status)
  }
  assert.ok(latest.statuses.includes('待寄回样品'))
  assert.equal(new Set(latest.statuses).size, latest.statuses.length)
})
