import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { applyLaborAction } from './labor-actions.js'
import { persistAndIssueContractExport } from './contract-export-commit.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

const row = {
  id: 'contract', production_quote_id: 'pq', labor_status: '老板审核', contract_status: '未下发',
  quoter_union_id: 'me', fields: {}, purchaser_union_id: 'me',
} as LaborQueryRow

for (const kind of ['labor', 'contract'] as const) {
  for (const revoked of ['job', 'policy', 'record'] as const) {
    test(`${kind} rechecks ${revoked} authorization after business locks`, async () => {
      const calls: string[] = []
      let locked = false
      const query = async (sql: string, params: unknown[] = []) => {
        calls.push(sql)
        if (sql.includes('FOR UPDATE OF pq,')) {
          locked = true
          return { rows: [kind === 'contract' ? { ...row, labor_status: '审核通过' } : { ...row,
            payload: { fields: {} }, effective_quoter_union_id: revoked === 'record' ? 'other' : 'me' }] }
        }
        if (sql.includes('FROM role_assignments')) {
          assert.equal(locked, true)
          const action = params[2] as string
          return { rows: revoked === 'job' || (revoked === 'policy' && action !== 'workspace.access')
            ? [] : [{ code: kind === 'labor' ? 'quoter' : 'purchaser', workspace: kind }] }
        }
        if (sql.includes('FROM labor_fee_confirmations') || sql.includes('FROM supplier_contracts')) {
          return { rows: revoked === 'record' ? [] : [{ ...row, labor_status: kind === 'contract' ? '审核通过' : row.labor_status }] }
        }
        return { rows: [] }
      }
      const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
      const run = kind === 'labor'
        ? () => applyLaborAction(pool, row, { userId: 'user', unionId: 'me', name: '测试' }, 'urgent', '', { roles: ['quoter', 'workspace_reader'] })
        : () => persistAndIssueContractExport(pool, loadConfig({ NODE_ENV: 'test' }),
          { roles: new Set(['purchaser', 'workspace_reader']), unionId: 'me', userId: 'user' },
          [{ ...row, labor_status: '审核通过' }], { buffer: Buffer.from('test'), fileName: 'test.xlsx' }, new Date())
      await assert.rejects(run(), new RegExp(kind === 'labor' ? 'labor_action_forbidden' : revoked === 'record' ? 'contract_export_changed' : 'contract_export_forbidden'))
      assert.ok(calls.some(sql => sql.includes('FROM role_assignments')))
      assert.equal(calls.some(sql => /^(UPDATE|INSERT|COMMIT)/.test(sql)), false)
      assert.equal(calls.at(-1), 'ROLLBACK')
    })
  }
}
