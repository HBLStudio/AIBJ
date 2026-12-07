import { isMobileProductionClient } from '../../shared/production-media'

type RoleLike = { code: string }

export function shouldRequireFollowerWpsHelper(
  roles: readonly RoleLike[] | null | undefined,
  userAgent: string,
  platform = '',
  maxTouchPoints = 0,
) {
  if (isMobileProductionClient(userAgent, platform, maxTouchPoints)) return false
  return Boolean(roles?.some((role) => role.code === 'order_follower'))
}
