import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { laborTransition } from '../../shared/labor-actions.js'
import { buildApp } from './app.js'
import { ContractExportError, exportSupplierContracts } from './contract-export.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

const config = loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8790' })

test('the standalone contract withdrawal endpoint is unavailable even with stale policy grants', async (t) => {
  let databaseQueries = 0
  const pool = {
    query: async () => {
      databaseQueries += 1
      throw new Error('standalone contract withdrawal must not query business data')
    },
  } as unknown as Pool
  const app = await buildApp(config, pool)
  t.after(() => app.close())
  const response = await app.inject({
    method: 'POST', url: '/api/supplier-contracts/actions',
    payload: { action: 'withdraw', recordIds: ['contract-1'] },
  })
  assert.equal(response.statusCode, 404)
  assert.equal(databaseQueries, 0)
})

for (const role of ['purchaser', 'super_admin']) {
  for (const [laborStatus, contractStatus, expectedError] of [
    ['老板审核', '已撤回', 'contract_approval_withdrawn'],
    ['审核通过', '已撤回', 'contract_approval_withdrawn'],
    ['老板审核', '未下发', 'contract_not_approved'],
    [null, '已下发', 'contract_not_approved'],
  ]) {
    test(`${role} cannot export ${laborStatus}/${contractStatus} before boss reapproval`, async () => {
      let queries = 0
      const pool = {
        query: async () => {
          queries += 1
          return { rows: [{ id: 'contract-1', production_quote_id: 'pq-1', labor_status: laborStatus, contract_status: contractStatus }] }
        },
        connect: async () => { throw new Error('ineligible exports must not start a transaction') },
      } as unknown as Pool
      await assert.rejects(exportSupplierContracts(pool, config, {
        recordIds: ['contract-1'], roles: new Set([role]), unionId: 'on-buyer', userId: 'buyer-id',
        createWorkbook: async () => { throw new Error('ineligible exports must not generate files') },
      }), (error: unknown) => error instanceof ContractExportError && error.status === 403 && error.message === expectedError)
      assert.equal(queries, 1)
    })
  }
}

test('a mixed selection containing a withdrawn contract cannot issue any contracts', async () => {
  const rows = [
    { id: 'approved', labor_status: '审核通过', contract_status: '未下发' },
    { id: 'withdrawn', labor_status: '老板审核', contract_status: '已撤回' },
  ] as LaborQueryRow[]
  const pool = {
    query: async () => ({ rows }),
    connect: async () => { throw new Error('mixed selection must not start a transaction') },
  } as unknown as Pool
  await assert.rejects(exportSupplierContracts(pool, config, {
    operation: 'issue', recordIds: rows.map((row) => row.id), roles: new Set(['purchaser']), unionId: 'on-buyer', userId: 'buyer-id',
  }), /contract_approval_withdrawn/)
})

test('a mixed selection containing an issued contract is rejected before workbook generation', async () => {
  const rows = [exportRow('未下发'), { ...exportRow('已下发'), id: 'contract-issued' }]
  const pool = {
    query: async () => ({ rows }),
    connect: async () => { throw new Error('ineligible issue must not start a transaction') },
  } as unknown as Pool
  await assert.rejects(exportSupplierContracts(pool, config, {
    operation: 'issue', recordIds: rows.map((row) => row.id), roles: new Set(['purchaser']), unionId: 'on-buyer', userId: 'buyer-id',
  }), /contract_issue_status_forbidden/)
})

for (const status of ['未下发', '已变更', '已下发']) {
  test(`download-only returns the workbook for ${status} without changing or archiving anything`, async (t) => {
    const row = exportRow(status)
    const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-download-only-'))
    t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
    const { pool, transactionQueries } = exportPool(row)
    const buffer = Buffer.from('download-only workbook')
    const result = await exportSupplierContracts(pool, { ...config, BUSINESS_DATA_DIR: businessDataDir }, {
      recordIds: [row.id], roles: new Set(['purchaser']), unionId: 'on-buyer', userId: 'buyer-id',
      createWorkbook: async () => ({ buffer, fileName: 'contract.xlsx' }),
    })
    assert.deepEqual(result.buffer, buffer)
    assert.equal(transactionQueries.some(({ sql }) => /^\s*(UPDATE|INSERT|DELETE)\b/.test(sql)), false)
    assert.deepEqual(await fs.readdir(businessDataDir), [])
  })
}

for (const previousStatus of ['未下发', '已下发']) {
  test(`boss reapproval after withdrawing ${previousStatus} allows a new issue`, async (t) => {
    const row = exportRow(previousStatus)
    const withdrawal = laborTransition('withdraw_approval', { contractStatus: previousStatus })!
    row.labor_status = withdrawal.laborStatus
    row.contract_status = withdrawal.contractStatus!
    const approval = laborTransition('approve', { contractStatus: row.contract_status, previouslyIssued: previousStatus === '已下发' })!
    row.labor_status = approval.laborStatus
    row.contract_status = approval.contractStatus!
    const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-reapproval-'))
    t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
    const { pool, transactionQueries } = exportPool(row)
    const buffer = Buffer.from('generated contract workbook')
    const result = await exportSupplierContracts(pool, { ...config, BUSINESS_DATA_DIR: businessDataDir }, {
      operation: 'issue', recordIds: [row.id], roles: new Set(['purchaser']), unionId: 'on-buyer', userId: 'buyer-id',
      createWorkbook: async () => ({ buffer, fileName: 'contract.xlsx' }),
    })
    assert.deepEqual(result.buffer, buffer)
    const issue = transactionQueries.find(({ sql }) => sql.includes('UPDATE production_quotes'))
    assert.equal(issue?.params?.[1], '已下发')
    assert.equal(transactionQueries.some(({ sql }) => sql.includes('INSERT INTO contract_export_records')), true)
    assert.equal(transactionQueries.at(-1)?.sql, 'COMMIT')
  })
}

test('withdrawal while generating the workbook prevents file persistence and issue', async (t) => {
  const row = exportRow('未下发')
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-concurrent-withdraw-'))
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
  const { pool, transactionQueries } = exportPool(row)
  await assert.rejects(exportSupplierContracts(pool, { ...config, BUSINESS_DATA_DIR: businessDataDir }, {
    operation: 'issue', recordIds: [row.id], roles: new Set(['purchaser']), unionId: 'on-buyer', userId: 'buyer-id',
    createWorkbook: async () => {
      row.labor_status = '老板审核'
      row.contract_status = '已撤回'
      return { buffer: Buffer.from('stale contract workbook'), fileName: 'contract.xlsx' }
    },
  }), (error: unknown) => error instanceof ContractExportError && error.status === 409)
  assert.equal(transactionQueries.some(({ sql }) => /^\s*(UPDATE|INSERT)\b/.test(sql)), false)
  assert.equal(transactionQueries.at(-1)?.sql, 'ROLLBACK')
  assert.deepEqual(await fs.readdir(businessDataDir), [])
})

test('price changes while generating the workbook cannot issue an already stale contract', async (t) => {
  const row = exportRow('未下发')
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-price-change-'))
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
  const { pool, transactionQueries } = exportPool(row)
  await assert.rejects(exportSupplierContracts(pool, { ...config, BUSINESS_DATA_DIR: businessDataDir }, {
    operation: 'issue', recordIds: [row.id], roles: new Set(['purchaser']), unionId: 'on-buyer', userId: 'buyer-id',
    createWorkbook: async () => {
      row.final_price = '12.345'
      return { buffer: Buffer.from('old price'), fileName: 'contract.xlsx' }
    },
  }), (error: unknown) => error instanceof ContractExportError && error.status === 409)
  assert.equal(transactionQueries.some(({ sql }) => /^\s*(UPDATE|INSERT)\b/.test(sql)), false)
  assert.deepEqual(await fs.readdir(businessDataDir), [])
})

test('a lost issue commit response reports an unconfirmed result and preserves the possible archive', async (t) => {
  const row = exportRow('已变更')
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-unconfirmed-'))
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
  const { pool, transactionQueries } = exportPool(row, true)
  await assert.rejects(exportSupplierContracts(pool, { ...config, BUSINESS_DATA_DIR: businessDataDir }, {
    operation: 'issue', recordIds: [row.id], roles: new Set(['purchaser']), unionId: 'on-buyer', userId: 'buyer-id',
    createWorkbook: async () => ({ buffer: Buffer.from('contract'), fileName: 'contract.xlsx' }),
  }), /contract_issue_unconfirmed/)
  assert.ok(transactionQueries.some(({ sql }) => sql.includes('INSERT INTO contract_export_items')))
  const archive = path.join(businessDataDir, 'contract-export-assets')
  const [directory] = await fs.readdir(archive)
  assert.equal((await fs.readdir(path.join(archive, directory!))).length, 1)
})

function exportRow(contractStatus: string): LaborQueryRow {
  return {
    id: 'contract-1', production_quote_id: 'pq-1', feishu_record_id: null, production_record_id: null,
    fields: {}, supplier_name: '测试供应商', labor_type: '原始工费', labor_status: '审核通过', contract_status: contractStatus,
    quoter_union_id: null, quoter_name: null, purchaser_union_id: 'on-buyer', purchaser_name: '采购员',
    final_amount: null, final_price: '10', final_plate_fee: '0', sync_status: 'synced',
    created_at: '2026-10-15T00:00:00.000Z', updated_at: '2026-10-15T00:00:00.000Z',
  }
}

function exportPool(row: LaborQueryRow, loseCommitResponse = false) {
  const transactionQueries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      transactionQueries.push({ sql, params })
      if (loseCommitResponse && sql === 'COMMIT') throw new Error('commit response lost')
      if (sql.includes('contract_purchase_batch_counters')) return { rows: [{ sequence_no: 1 }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'purchaser', workspace: 'contract' }] }
      if (sql.includes('FROM supplier_contracts c') && !sql.includes('FOR UPDATE')) return { rows: [{ ...row }] }
      if (sql.includes('FOR UPDATE OF pq, c')) return { rows: row.labor_status === '审核通过' ? [{ ...row }] : [] }
      return { rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM supplier_contracts c')) return { rows: [{ ...row }] }
      if (sql.includes('FROM reference_records r')) return { rows: [{ payload: { fields: { 供应商名称: '测试供应商' } }, purchaser_union_id: 'on-buyer' }] }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => client,
  } as unknown as Pool
  return { pool, transactionQueries }
}

test('contract export releases its transaction connection before procurement notification queries', async (t) => {
  const row = { ...exportRow('未下发'), production_record_id: 'production-1' }
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-notify-drain-'))
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
  const { pool, transactionQueries } = exportPool(row)
  let released = false
  let notifiedAfterRelease = false
  const originalConnect = pool.connect.bind(pool)
  pool.connect = (async () => {
    const client = await originalConnect()
    client.release = () => { released = true }
    return client
  }) as typeof pool.connect
  const originalQuery = pool.query.bind(pool)
  pool.query = (async (sql: string, ...args: unknown[]) => {
    if (sql.includes('payload_handler') && sql.includes('FROM production_orders')) {
      notifiedAfterRelease = released
      // A notification outage must leave the committed archive intact.
      throw new Error('notification lookup unavailable')
    }
    return originalQuery(sql, ...args as never[])
  }) as typeof pool.query
  const result = await exportSupplierContracts(pool, { ...config, BUSINESS_DATA_DIR: businessDataDir }, {
    operation: 'issue', recordIds: [row.id], roles: new Set(['purchaser']), unionId: 'on-buyer', userId: 'buyer-id',
    createWorkbook: async () => ({ buffer: Buffer.from('contract'), fileName: 'contract.xlsx' }),
  })
  assert.equal(notifiedAfterRelease, true)
  assert.equal(transactionQueries.at(-1)?.sql, 'COMMIT')
  const [directory] = await fs.readdir(path.join(businessDataDir, 'contract-export-assets'))
  assert.equal((await fs.readdir(path.join(businessDataDir, 'contract-export-assets', directory!))).length, 1)
  assert.equal(result.buffer.toString(), 'contract')
})
