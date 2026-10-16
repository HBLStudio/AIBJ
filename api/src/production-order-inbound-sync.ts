import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'

type SyncAction = 'changed' | 'deleted'

export async function syncProductionOrderFromFeishu(
  _pool: Pool,
  _config: AppConfig,
  _recordId: string,
  _action: SyncAction = 'changed',
) {
  return { ignored: true }
}
