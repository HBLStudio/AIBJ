export function productionSyncStatusLabel(status: string | null | undefined) {
  if (status === 'synced') return '飞书已同步'
  if (status === 'pending') return '本地已保存，待飞书同步'
  if (status === 'failed') return '本地已保存，飞书同步失败'
  if (status === 'local_only') return '仅本地流程'
  return '同步状态未知'
}

export function productionSyncStatusTone(status: string | null | undefined) {
  if (status === 'synced' || status === 'local_only') return 'text-[#52645c]'
  if (status === 'failed') return 'text-danger'
  return 'text-[#8b6b22]'
}
