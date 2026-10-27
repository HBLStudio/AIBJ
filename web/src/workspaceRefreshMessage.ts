/**
 * Explains why a list can still contain rows after a refresh request failed.
 * Keeping this copy in one place makes the recovery state consistent across workspaces.
 */
export function workspaceRefreshMessage(message: string, hasStaleData: boolean): string {
  return hasStaleData
    ? `${message} 已保留上次成功加载的数据，请重试以获取最新结果。`
    : message
}
