import { lazy, Suspense, type ComponentProps } from 'react'
import { AsyncLoadBoundary } from './AsyncLoadBoundary'
import { WorkspaceLoading } from './WorkspaceLoading'

const Page = lazy(() => import('./AccessDeniedPage').then(({ AccessDeniedPage }) => ({ default: AccessDeniedPage })))
type Props = ComponentProps<typeof import('./AccessDeniedPage').AccessDeniedPage>

export function AccessDeniedPage(props: Props) {
  return <AsyncLoadBoundary><Suspense fallback={<WorkspaceLoading />}><Page {...props} /></Suspense></AsyncLoadBoundary>
}
