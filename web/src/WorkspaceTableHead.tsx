import type { ThHTMLAttributes, ReactNode } from 'react'

export function WorkspaceTableHead({ children }: { children: ReactNode }) {
  return <thead data-workspace-table-head><tr>{children}</tr></thead>
}

export function WorkspaceHeaderCell({ children, className = 'sticky top-0 z-[3] bg-surface-muted', align = 'center', wrap = false, ...props }: ThHTMLAttributes<HTMLTableCellElement> & { wrap?: boolean }) {
  return (
    <th scope="col" {...props} className={`${className} ${wrap ? 'h-auto min-h-[42px] whitespace-normal' : 'h-[42px] whitespace-nowrap'} border-b border-border px-2 text-xs font-semibold text-muted ${align === 'left' ? 'text-left' : align === 'right' ? 'text-right' : 'text-center'}`}>
      {children}
    </th>
  )
}
