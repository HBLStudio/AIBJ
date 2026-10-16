export function quoteIsUrgent(status: string | null | undefined, urgentAt: string | Date | null | undefined) {
  return (status === '报价审核' || status === 'quote_review') && Boolean(urgentAt)
}

export function quoteUrgentMode(action: string, urgent?: boolean): 'set' | 'clear' | 'keep' {
  if (action === 'urgent' || (action === 'submit_review' && urgent)) return 'set'
  if (action === 'transfer') return 'keep'
  return 'clear'
}
