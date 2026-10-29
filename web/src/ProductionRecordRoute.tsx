import { lazy, type ComponentProps } from 'react'
import { Navigate, useLocation } from 'react-router'
import { isMobileProductionClient } from '../../shared/production-media'
import { workspaceListReturnPath } from './workspaceReturnPath'

const MobileProductionDetail = lazy(() => import('./ProductionDetailPage').then(({ ProductionDetailPage }) => ({ default: ProductionDetailPage })))

export default function ProductionRecordRoute(props: ComponentProps<typeof MobileProductionDetail>) {
  const location = useLocation()
  const mobile = typeof navigator !== 'undefined' && isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)
  if (!mobile) {
    const returnTo = workspaceListReturnPath(location.state, '/production-orders')
    const listPath = returnTo === '/production-orders' || returnTo.startsWith('/production-orders?') ? returnTo : '/production-orders'
    return <Navigate to={listPath} replace />
  }
  return <MobileProductionDetail {...props} />
}
