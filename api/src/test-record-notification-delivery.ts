import type { Pool } from 'pg'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { notificationTestRecordSql, unscopedNotificationAlertSql } from './test-record-bypass-sql.js'

export function testRecordNotificationDeliverySql(alias: string) {
  return `(NOT (${unscopedNotificationAlertSql(alias)}) AND
    (${alias}.recipient_union_id = '${TEST_RECORD_OWNER_UNION_ID}'
      OR NOT (${notificationTestRecordSql(`${alias}.entity_type`, `${alias}.entity_id`)})))`
}

/** Preserve the notification and any old receipt; do not send or re-urge it. */
export async function suppressTestRecordDelivery(pool: Pick<Pool, 'query'>, id: string, allowed: boolean | undefined) {
  if (allowed !== false) return false
  await pool.query("UPDATE notifications SET feishu_status = 'not_applicable' WHERE id = $1", [id])
  return true
}
