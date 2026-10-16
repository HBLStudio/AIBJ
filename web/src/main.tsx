import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider } from 'react-router'
import './styles.css'
import App from './App'
import { ImagePreviewProvider } from './ImagePreview'
import { installNumberInputKeyboardOnly } from './numberInputKeyboardOnly'
import { OperationCenterProvider } from './OperationCenter'

installNumberInputKeyboardOnly()

const router = createBrowserRouter([{
  path: '*',
  element: (
    <OperationCenterProvider>
      <ImagePreviewProvider>
        <App />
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
