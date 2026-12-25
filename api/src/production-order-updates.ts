import crypto from 'node:crypto'
import { enqueueJob } from './job-enqueue.js'


export type QueryClient = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ id?: string }> }> }


export async function resolveBossUnionId(client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ feishu_union_id: string }> }> }) {
  const result = await client.query(
    `SELECT u.feishu_union_id
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'boss'
      WHERE u.is_active = true AND u.name = '吴缺' AND u.feishu_union_id IS NOT NULL
        AND u.feishu_union_id NOT LIKE 'ou_%'
      LIMIT 1`,
  )
  return result.rows[0]?.feishu_union_id ?? null
}


export async function enqueueProductionUpdate(
  client: QueryClient,
  orderId: string,
  recordId: string | null,
  fields: Record<string, unknown>,
  idempotencyKey?: string,
) {
  if (!recordId || !Object.keys(fields).length) return
  const outbox = idempotencyKey
    ? await client.query(
      `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
       VALUES ('feishu.production_order.update', 'production_order', $1, $2, $3)
       ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO NOTHING RETURNING id`,
      [orderId, { orderId, recordId, fields }, idempotencyKey],
    ) as { rows: Array<{ id: string }> }
    : await client.query(
      `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload)
       VALUES ('feishu.production_order.update', 'production_order', $1, $2) RETURNING id`,
      [orderId, { orderId, recordId, fields }],
    ) as { rows: Array<{ id: string }> }
  let outboxId: string | undefined = outbox.rows[0]?.id
  if (!outboxId && idempotencyKey) {
    const existing = await client.query(
      'SELECT id FROM outbox_messages WHERE idempotency_key = $1',
      [idempotencyKey],
    ) as { rows: Array<{ id?: string }> }
    outboxId = existing.rows[0]?.id
  }
  if (!outboxId) return
  await enqueueJob(client, 'feishu.production_order.update', {
    orderId,
    recordId,
    fields,
    outboxId,
  })
}


export async function setProductionWorkflowStatusByRecordId(
  client: QueryClient,
  recordId: string | null | undefined,
  status: string,
) {
  const id = recordId?.trim() || null
  if (!id) return
  await client.query(
    `UPDATE production_orders
        SET workflow_status = $2
      WHERE (feishu_record_id = $1 OR id::text = $1) AND deleted_at IS NULL AND workflow_status IS DISTINCT FROM $2
        AND COALESCE(workflow_status, '') NOT IN ('待确认作废', '已作废', '已结单')
        AND COALESCE(pause_status, '') NOT IN ('待确认暂停', '已暂停', '待确认启用')
        AND COALESCE(void_status, '') <> '作废'`,
    [id, status],
  )
}


export async function applyProductionContractExportStatus(client: QueryClient, recordId: string | null | undefined) {
  const id = recordId?.trim() || null
  if (!id) return
  await client.query(
    `UPDATE production_orders
        SET workflow_status = CASE
          WHEN order_type = '大货' AND payload->>'needsMold' = 'true' THEN '待提交模具影像'
          WHEN order_type IN ('样品', '大货') THEN '待提交样品图'
          ELSE '已完成'
        END
      WHERE (feishu_record_id = $1 OR id::text = $1) AND deleted_at IS NULL
        AND COALESCE(pause_status, '') NOT IN ('待确认暂停', '已暂停', '待确认启用')
        AND workflow_status IN ('工费确认中', '待合同下单', '待确认供应商')`,
    [id],
  )
}


export async function revertProductionContractExportStatus(client: QueryClient, recordId: string | null | undefined) {
  const id = recordId?.trim() || null
  if (!id) return
  await client.query(
    `UPDATE production_orders
        SET workflow_status = '工费确认中'
      WHERE (feishu_record_id = $1 OR id::text = $1) AND deleted_at IS NULL
        AND (workflow_status IN ('已完成', '待寄回样品', '待提交模具影像', '待确认模具影像', '待提交样品图')
          OR (workflow_status = '待确认样品' AND payload->>'needsProductImages' = 'false'))`,
    [id],
  )
}


export async function revertProductionContractIssueStatus(client: QueryClient, recordId: string | null | undefined) {
  const id = recordId?.trim() || null
  if (!id) return
  await client.query(
    `UPDATE production_orders
        SET workflow_status = '待合同下单'
      WHERE (feishu_record_id = $1 OR id::text = $1) AND deleted_at IS NULL
        AND (workflow_status IN ('已完成', '待寄回样品', '待提交模具影像', '待确认模具影像', '待提交样品图')
          OR (workflow_status = '待确认样品' AND payload->>'needsProductImages' = 'false'))`,
    [id],
  )
}


export async function enqueueProductionOrderFieldUpdate(
  client: QueryClient,
  input: { recordId: string | null | undefined; fields: Record<string, unknown>; idempotencyKey?: string; preserveClosedOrder?: boolean },
) {
  const recordId = input.recordId?.trim() || null
  if (!recordId || !Object.keys(input.fields).length) return
  const found = await client.query(
    `SELECT id, feishu_record_id, deleted_at, workflow_status FROM production_orders
      WHERE (feishu_record_id = $1 OR id::text = $1)
      ORDER BY CASE WHEN feishu_record_id = $1 THEN 0 ELSE 1 END
      LIMIT 1`,
    [recordId],
  ) as { rows: Array<{ id: string; feishu_record_id: string | null; deleted_at: Date | string | null; workflow_status: string | null }> }
  const order = found.rows[0]
  if (order?.deleted_at) return
  if (input.preserveClosedOrder && order?.workflow_status === '已结单') return
  // A missing local UUID is never a valid remote record target.
  if (!order && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recordId)) return
  const orderId = order?.id ?? crypto.randomUUID()
  if (found.rows[0]?.id) {
    await client.query(
      `UPDATE production_orders
          SET payload = jsonb_set(
                COALESCE(payload, '{}'::jsonb),
                '{fields}',
                COALESCE(payload->'fields', '{}'::jsonb) || $2::jsonb,
                true
              ),
              sync_status = CASE WHEN feishu_record_id IS NULL THEN sync_status ELSE 'pending' END
        WHERE id = $1`,
      [found.rows[0].id, JSON.stringify(input.fields)],
    )
  }
  if (order && !order.feishu_record_id) return
  await enqueueProductionUpdate(client, orderId, order?.feishu_record_id ?? recordId, input.fields, input.idempotencyKey)
}
