import { Coins, Factory, FileText, ScrollText, type LucideIcon } from 'lucide-react'
import type { DocumentKind } from '../../shared/document-relationships'

export type DocumentKindVisual = {
  icon: LucideIcon
  dot: string
  badge: string
  card: string
  centerCard: string
  header: string
  centerHeader: string
  centerTag: string
  actionButton: string
}

export const documentKindVisuals: Record<DocumentKind, DocumentKindVisual> = {
  quotation: {
    icon: FileText,
    dot: 'bg-blue-600',
    badge: 'border border-blue-200 bg-blue-50 text-blue-800',
    card: 'border border-blue-300/90 border-l-4 border-l-blue-600 bg-white hover:border-blue-400',
    centerCard: 'border-2 border-blue-600 bg-[#f5f9ff] ring-4 ring-blue-500/25 shadow-[0_12px_28px_-4px_rgba(37,99,235,0.28)]',
    header: 'border-b border-blue-100 bg-blue-50/90 text-blue-900',
    centerHeader: 'border-b border-blue-700/80 bg-blue-600 text-white',
    centerTag: 'bg-white text-blue-700',
    actionButton: 'text-blue-700 hover:bg-blue-50',
  },
  production: {
    icon: Factory,
    dot: 'bg-emerald-600',
    badge: 'border border-emerald-200 bg-emerald-50 text-emerald-800',
    card: 'border border-emerald-300/90 border-l-4 border-l-emerald-600 bg-white hover:border-emerald-400',
    centerCard: 'border-2 border-emerald-600 bg-[#f3fcf8] ring-4 ring-emerald-500/25 shadow-[0_12px_28px_-4px_rgba(5,150,105,0.28)]',
    header: 'border-b border-emerald-100 bg-emerald-50/90 text-emerald-900',
    centerHeader: 'border-b border-emerald-700/80 bg-emerald-600 text-white',
    centerTag: 'bg-white text-emerald-800',
    actionButton: 'text-emerald-700 hover:bg-emerald-50',
  },
  labor: {
    icon: Coins,
    dot: 'bg-amber-500',
    badge: 'border border-amber-200 bg-amber-50 text-amber-900',
    card: 'border border-amber-300/90 border-l-4 border-l-amber-500 bg-white hover:border-amber-400',
    centerCard: 'border-2 border-amber-500 bg-[#fffcf2] ring-4 ring-amber-500/25 shadow-[0_12px_28px_-4px_rgba(217,119,6,0.28)]',
    header: 'border-b border-amber-100 bg-amber-50/90 text-amber-950',
    centerHeader: 'border-b border-amber-600/80 bg-amber-500 text-white',
    centerTag: 'bg-white text-amber-800',
    actionButton: 'text-amber-800 hover:bg-amber-50',
  },
  contract: {
    icon: ScrollText,
    dot: 'bg-violet-600',
    badge: 'border border-violet-200 bg-violet-50 text-violet-800',
    card: 'border border-violet-300/90 border-l-4 border-l-violet-600 bg-white hover:border-violet-400',
    centerCard: 'border-2 border-violet-600 bg-[#f8f5ff] ring-4 ring-violet-500/25 shadow-[0_12px_28px_-4px_rgba(124,58,237,0.28)]',
    header: 'border-b border-violet-100 bg-violet-50/90 text-violet-900',
    centerHeader: 'border-b border-violet-700/80 bg-violet-600 text-white',
    centerTag: 'bg-white text-violet-800',
    actionButton: 'text-violet-700 hover:bg-violet-50',
  },
}
