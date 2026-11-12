import type { Client } from 'pg'

export const syntheticSession = 'isolated-perf-session'
export const syntheticUnion = 'on_isolated_perf'

export async function seedListFixtures(client: Client, rows: number) {
  await client.query(`INSERT INTO users (name, feishu_union_id) VALUES ('合成测量人员', $1)`, [syntheticUnion])
  await client.query(`INSERT INTO role_assignments (user_id, role_id)
    SELECT u.id, r.id FROM users u CROSS JOIN roles r WHERE u.feishu_union_id=$1 AND r.code='super_admin'`, [syntheticUnion])
  await client.query(`INSERT INTO auth_sessions (id, union_id, name, expires_at)
    VALUES ($1,$2,'合成测量人员',now()+interval '1 hour')`, [syntheticSession, syntheticUnion])
  for (let index = 1; index <= 5; index++) {
    const union = syntheticUnion + '-' + index
    await client.query(`INSERT INTO users (name, feishu_union_id) VALUES ('合成并发测量人员', $1)`, [union])
    await client.query(`INSERT INTO role_assignments (user_id, role_id)
      SELECT u.id,r.id FROM users u CROSS JOIN roles r WHERE u.feishu_union_id=$1 AND r.code='super_admin'`, [union])
    await client.query(`INSERT INTO auth_sessions (id,union_id,name,expires_at)
      VALUES ($1,$2,'合成并发测量人员',now()+interval '1 hour')`, [syntheticSession + '-' + index, union])
  }
  await client.query(`INSERT INTO quotes (id, payload, created_at)
    SELECT md5('perf-quote-'||n)::uuid,
      jsonb_build_object('fields',jsonb_build_object('SKU','PERF-'||n,'材质','铜','款式','耳钉','生产要求','合成测量')),
      '2026-11-12T00:00:00Z'::timestamptz - n*interval '1 second'
    FROM generate_series(1,$1::int) n`, [rows])
  await client.query(`INSERT INTO production_orders
    (id,quote_id,quote_version,create_method,salesperson_union_id,handler_union_id,sku,order_type,workflow_status,payload,created_at)
    SELECT md5('perf-order-'||n)::uuid,md5('perf-quote-'||n)::uuid,1,'manual',$2,$2,'PERF-'||n,
      CASE WHEN n%2=0 THEN '大货' ELSE '样品' END,'待确认供应商',
      jsonb_build_object('origin','test','sku','PERF-'||n,'material','铜','style','耳钉','supplier','合成供应商'||(n%7)),
      '2026-11-12T00:00:00Z'::timestamptz - n*interval '1 second'
    FROM generate_series(1,$1::int) n`, [rows, syntheticUnion])
  await client.query(`INSERT INTO production_quotes
    (id,source_base_token,source_table_id,feishu_record_id,production_order_id,labor_type,labor_status,contract_status,
      effective_quoter_union_id,supplier_name,payload,created_at)
    SELECT md5('perf-pq-'||n)::uuid,'synthetic','synthetic','synthetic-'||n,md5('perf-order-'||n)::uuid,
      '原始工费',CASE n%3 WHEN 0 THEN '老板审核' WHEN 1 THEN '报价处理' ELSE '审核通过' END,'未下发',$2,
      '合成供应商'||(n%7),jsonb_build_object('fields',jsonb_build_object('SKU','PERF-'||n,'材质','铜','款式','耳钉',
      '订单类型',CASE WHEN n%2=0 THEN '大货' ELSE '样品' END,'生产要求','合成测量','下单数量',5)),
      '2026-11-12T00:00:00Z'::timestamptz - n*interval '1 second'
    FROM generate_series(1,$1::int) n`, [rows, syntheticUnion])
  await client.query(`INSERT INTO labor_fee_confirmations (id,production_quote_id,final_price,created_at,updated_at)
    SELECT md5('perf-labor-'||n)::uuid,md5('perf-pq-'||n)::uuid,3.547,
      '2026-11-12T00:00:00Z'::timestamptz - n*interval '1 second',
      '2026-11-12T00:00:00Z'::timestamptz - n*interval '1 second'
    FROM generate_series(1,$1::int) n`, [rows])
  await client.query(`INSERT INTO supplier_contracts (id,production_quote_id,supplier_name)
    SELECT md5('perf-contract-'||n)::uuid,md5('perf-pq-'||n)::uuid,'合成供应商'||(n%7)
    FROM generate_series(1,$1::int) n`, [rows])
  for (const table of ['users', 'role_assignments', 'auth_sessions', 'quotes', 'production_orders',
    'production_quotes', 'labor_fee_confirmations', 'supplier_contracts', 'quote_list_positions', 'permission_policies']) await client.query(`ANALYZE ${table}`)
}
