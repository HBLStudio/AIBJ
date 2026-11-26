import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionCustomExportRoutes } from '../src/production-custom-export.js'
import { registerProductionListRoutes } from '../src/production-order-list-routes.js'

export async function customExportSameOwnerFixture(options: {
  roles?: string[]; count?: number; saved?: string[]; bridge?: boolean
} = {}) {
  const roles = options.roles ?? ['sales']
  const policy = { bridge: options.bridge !== false, denySource: false, denyTarget: false }
  const saved = { fields: options.saved ?? null as string[] | null }
  let writes = 0
  let reads = 0
  const rows = Array.from({ length: options.count ?? 3 }, (_, index) => ({
    id: `export-${index + 1}`, business_id: `SC-EXPORT-${index + 1}`, feishu_record_id: null,
    salesperson_union_id: index % 3 === 2 ? 'another-sales' : 'person',
    handler_union_id: index % 3 === 1 ? 'another-follower' : 'person',
    workflow_status: '待确认供应商', create_method: 'manual', order_type: '大货',
    sku: `BUSINESS-${index + 1}`, business_sku: `BUSINESS-${index + 1}`, follower_sku: `FOLLOWER-${index + 1}`,
    contract_status: null, supplier: `供应商${index + 1}`, product_images: [],
    list_payload: { supplierUnitPrice: index === 0 ? 0 : 10 + index, importedTotal: index === 0 ? '0' : String(20 + index) },
    created_at: '2026-11-25T00:00:00Z',
  }))
  const sourceKeys = () => ['workspace.access',
    ...(roles.includes('sales') && !policy.denySource ? ['production.order.edit_sales'] : []),
    ...(roles.includes('order_follower') && !policy.denyTarget ? ['production.order.edit_follower'] : []),
  ]
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'person', user_id: 'user', gray_enabled: true, acting_as_role: null }] }
    if (sql.startsWith('SELECT DISTINCT r.code')) return { rows: roles.map(code => ({ code, workspace: 'production' })) }
    if (sql.includes('FROM personnel_workspace_scopes')) return { rows: roles.map(role_code => ({ role_code, workspace: 'production' })) }
    if (sql.includes('SELECT DISTINCT deny.action_key')) return { rows: policy.denyTarget ? [{ action_key: 'production.order.edit_follower' }] : [] }
    if (sql.includes('SELECT DISTINCT p.action_key')) {
      if (sql.includes('FROM role_assignments')) return { rows: sourceKeys().map(action_key => ({ action_key, role_code: roles[0] })) }
      return { rows: policy.bridge ? ['workspace.access', 'production.order.edit_follower'].map(action_key => ({ action_key })) : [] }
    }
    if (sql.includes('production_custom_export_preferences')) {
      if (sql.startsWith('INSERT')) { saved.fields = JSON.parse(String(values[1])); writes++ }
      return { rows: saved.fields ? [{ fields: saved.fields }] : [] }
    }
    if ((sql.startsWith('SELECT DISTINCT') && sql.includes('AS value')) || sql.includes('AS "todo"')) return { rows: [] }
    if (sql.trimStart().startsWith('SELECT COUNT(')) return { rows: [{ count: String(rows.length), all_count: String(rows.length) }] }
    if (sql.includes('FROM production_orders po')) {
      reads++
      return { rows: sql.includes('po.id::text = ANY($1::text[])') ? rows.filter(row => (values[0] as string[]).includes(row.id)) : rows }
    }
    return { rows: [] }
  }
  const pool = { query } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
  await registerProductionListRoutes(app, config, pool)
  await registerProductionCustomExportRoutes(app, config, pool)
  const request = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown) => app.inject({ method, url, payload, headers: { cookie: 'test_session=test' } })
  return { app, request, rows, roles, policy, saved, counts: () => ({ writes, reads }) }
}

