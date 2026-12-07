import type { ReactNode } from 'react'

export function ProductionDetailSection({ title, badge, children }: { title: string; badge?: ReactNode; children: ReactNode }) {
  return <section aria-label={title} className="min-w-0 rounded-lg border border-border-subtle bg-white"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-3.5 py-2.5"><h3 className="text-sm font-semibold text-ink">{title}</h3>{badge}</div><div className="min-w-0 p-3.5">{children}</div></section>
}
