import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router'
import { emptyWorkspaceListView, parseWorkspaceListViewSearch } from './workspaceListViewState'

// Same-page notification navigation must apply URL search without unmounting unsaved drafts.
export function useProductionNotificationNavigation(apply: (search: ReturnType<typeof parseWorkspaceListViewSearch>) => void) {
  const location = useLocation()
  const previous = useRef(location.key)
  useEffect(() => {
    if (previous.current === location.key) return
    previous.current = location.key
    if (!location.state?.notificationId) return
    apply(parseWorkspaceListViewSearch(location.search, emptyWorkspaceListView({ status: 'all' })))
  }, [location.key, location.search, location.state, apply])
}
