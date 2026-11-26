import { ApiError, RequestConnectionError, RequestTimeoutError } from './apiClient'
import { errorRequestId } from './requestTrace'

export type ProductionPersonalViewRequestKind = 'read' | 'write'

export function productionPersonalViewErrorText(reason: unknown, kind: ProductionPersonalViewRequestKind = 'write') {
  const action = reason instanceof RequestTimeoutError && kind === 'write'
    ? '个人视图同步结果尚未确认'
    : kind === 'write' ? '个人视图同步失败' : '个人视图读取失败'
  let message: string

  if (reason instanceof RequestTimeoutError) {
    message = kind === 'write'
      ? '等待个人视图服务响应超时，操作结果尚未确认。请刷新视图列表核对状态后再决定是否重试。'
      : '读取个人视图超时，请稍后刷新重试。'
  } else if (reason instanceof RequestConnectionError || (reason instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(reason.message))) {
    message = '网络连接中断，无法连接个人视图服务，请检查网络后重试。'
  } else if (reason instanceof ApiError) {
    if (reason.status === 401) message = '登录状态已失效，请刷新后重新登录。'
    else if (reason.code === 'production_personal_view_duplicate_name') message = '视图名称已存在，请换一个名称。'
    else if (reason.code === 'production_personal_view_limit') message = '个人视图最多 20 个，请先删除不再使用的视图。'
    else if (reason.status === 400) message = '个人视图设置未通过服务端校验，请检查筛选、排序和布局后重试。'
    else if (reason.status === 403) message = '当前账号没有个人视图操作权限，请刷新后确认账号权限。'
    else if (reason.status === 404 || reason.status === 410) message = '个人视图不存在或已不可用，请刷新视图列表后重试。'
    else if (reason.status === 409) message = '个人视图状态已发生变化，请刷新视图列表后重试。'
    else if (reason.status >= 500) message = '服务端暂时无法处理个人视图请求，请刷新视图列表核对状态后再重试。'
    else message = '个人视图请求未完成，请稍后刷新重试。'
  } else {
    message = '个人视图请求未完成，请稍后刷新重试。'
  }

  const requestId = errorRequestId(reason)
  return `${action}：${message}${requestId ? ` 请求 ID：${requestId}` : ''}`
}
