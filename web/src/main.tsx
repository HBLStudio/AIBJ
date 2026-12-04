import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider } from 'react-router'
import './styles.css'
import App from './App'
import { ImagePreviewProvider } from './ImagePreview'
import { installNumberInputKeyboardOnly } from './numberInputKeyboardOnly'
import { OperationCenterProvider } from './OperationCenter'
import { SessionRecoveryBoundary, SessionRecoveryComplete } from './SessionRecoveryBoundary'
import { WorkspaceLoading } from './WorkspaceLoading'
import { installBrowserResourceTimings } from './browserResourceTiming'
import { watchForSignOut } from './authSignOut'

const LegacyRecordPage = lazy(() => import('./LegacyRecordPage'))

installNumberInputKeyboardOnly()
installBrowserResourceTimings()
watchForSignOut()

const router = createBrowserRouter([{
  path: '*',
  element: (
    window.location.pathname.startsWith('/legacy-record/') ? <Suspense fallback={<WorkspaceLoading />}><LegacyRecordPage /></Suspense> : window.location.pathname === '/auth/recovered' ? <SessionRecoveryComplete /> : <OperationCenterProvider>
      <ImagePreviewProvider>
        <SessionRecoveryBoundary><App /></SessionRecoveryBoundary>
      </ImagePreviewProvider>
    </OperationCenterProvider>
  ),
}])

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
