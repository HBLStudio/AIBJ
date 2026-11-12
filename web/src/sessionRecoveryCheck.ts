import { ApiError, requestJson } from './apiClient'
import { sameSessionPermissions, type SessionIdentity } from './sessionRecovery'

export async function checkRecoveredSession(original: SessionIdentity) {
  try {
    let { user } = await requestJson<{ user: SessionIdentity }>('/api/auth/me')
    if (user.unionId !== original.unionId) throw new Error(`当前登录账号与原账号不同，请使用“${original.name}”重新登录。未保存内容仍保留。`)
    if ((user.actingRoleCode ?? null) !== (original.actingRoleCode ?? null)) {
      await requestJson('/api/auth/acting-role', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ roleCode: original.actingRoleCode ?? null }),
      })
      user = (await requestJson<{ user: SessionIdentity }>('/api/auth/me')).user
    }
    if (!sameSessionPermissions(original, user)) throw new Error('账号身份或权限已发生变化，暂不能继续提交。未保存内容仍保留，请联系管理员核对后重新检查。')
    return user
  } catch (reason) {
    if (reason instanceof ApiError) {
      if (reason.status === 401) throw new Error('尚未恢复登录，请先完成飞书登录，再重新检查。')
      if (reason.status === 403) throw new Error('原工作身份已无法恢复，未保存内容仍保留，请联系管理员核对权限。')
      throw new Error('登录服务暂不可用，请稍后重新检查。')
    }
    if (reason instanceof TypeError) throw new Error('无法连接登录服务，请检查网络后重新检查。')
    throw reason
  }
}
