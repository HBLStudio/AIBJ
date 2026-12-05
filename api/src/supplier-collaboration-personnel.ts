import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { signCollaborationRequest, type CollaborationConfig } from './supplier-collaboration-outbox.js'

type Personnel = { 飞书统一身份: string; 姓名: string; 采购员: boolean; 跟单员: boolean }

export async function pushCollaborationPersonnel(pool: Pool, config: CollaborationConfig, send: typeof fetch = fetch) {
  if (!config.targetBaseUrl || !config.dataScope) return
  const { rows } = await pool.query<{ sequence: number; people: Personnel[] }>(`
    SELECT (extract(epoch FROM statement_timestamp()) * 1000000)::bigint::float8 AS sequence,
      COALESCE(jsonb_agg(jsonb_build_object('飞书统一身份', identity, '姓名', name,
        '采购员', buyer, '跟单员', follower) ORDER BY identity), '[]'::jsonb) AS people
    FROM (
      SELECT u.feishu_union_id AS identity, u.name,
        bool_or(r.code='purchaser') AS buyer, bool_or(r.code='order_follower') AS follower
      FROM users u JOIN role_assignments ra ON ra.user_id=u.id AND ra.is_active
      JOIN roles r ON r.id=ra.role_id AND r.code IN ('purchaser','order_follower')
      WHERE u.is_active AND u.feishu_union_id ~ '^on_[A-Za-z0-9_-]+$'
      GROUP BY u.feishu_union_id,u.name
    ) roster`)
  const { sequence, people } = rows[0]
  const eventId = randomUUID()
  const path = '/api/integrations/aibj/personnel-snapshots'
  const body = JSON.stringify({ 协议版本: 1, 事件编号: eventId, 来源系统: 'AIBJ',
    运行环境: config.env, 数据范围: config.dataScope, 同步序号: sequence, 人员名单: people })
  const headers = signCollaborationRequest({ env: config.env, method: 'POST', path, eventId, body,
    timestamp: String(Math.floor(Date.now() / 1000)), keyId: config.keyId, secret: config.secret })
  const response = await send(`${config.targetBaseUrl.replace(/\/$/, '')}${path}`, {
    method: 'POST', headers, body, signal: AbortSignal.timeout(5000), redirect: 'error',
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`人员同步失败（${response.status}）`)
  }
  const receipt = await response.json() as { 同步序号?: number; 接收结果?: string }
  if (receipt.同步序号 !== sequence || !['已接收','旧版本已忽略'].includes(receipt.接收结果 ?? '')) {
    throw new Error('人员同步回执无效')
  }
}
