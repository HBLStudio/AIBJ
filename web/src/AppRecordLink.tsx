import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useOpenRecordsInNewTab } from './operationSettings'

const defaultClassName = 'break-all font-mono text-xs text-brand underline decoration-border-strong underline-offset-2 hover:text-brand-hover'

export function AppRecordLink({
  to,
  children,
  className = defaultClassName,
  title,
}: {
  to: string
  children: ReactNode
  className?: string
  title?: string
}) {
  const openInNewTab = useOpenRecordsInNewTab()
  return (
    <Link
      to={to}
      target={openInNewTab ? '_blank' : undefined}
      rel={openInNewTab ? 'noopener noreferrer' : undefined}
      title={title}
      onClick={(event) => event.stopPropagation()}
      className={className}
    >
      {children}
    </Link>
  )
}
