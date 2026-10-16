import type { ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'

export function LoadingStatus({ children }: { children: ReactNode }) {
  return <span role="status" aria-live="polite" className="inline-flex items-center justify-center gap-2 text-muted"><LoaderCircle size={14} aria-hidden="true" className="shrink-0 animate-spin motion-reduce:animate-none" />{children}</span>
}
