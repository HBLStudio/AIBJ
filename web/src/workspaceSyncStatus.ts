export function displayWorkspaceSyncStatus(status: string | null | undefined) {
  if (status === 'synced') return '已同步'
  if (status === 'pending') return '待同步'
  if (status === 'failed') return '同步失败'
  return '状态待核对'
}
