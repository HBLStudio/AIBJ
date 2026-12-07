export const SEMI_FINISHED_WEIGHT_HINT = '半成品重量是克重：表内单位重量(g/m)×佩戴链长(米)+配件重量。链长默认厘米，50 表示 50cm 不是 50m。半成品工费是金额，按同一段米数×单位工费计算。'

export function displayedSemiFinishedWeight(derived: string | undefined, stored: string) {
  return derived !== undefined ? derived : stored
}

export function canEditQuoteSilverPrice(isSalesView: boolean, canEditSilverPrice?: boolean, canEdit?: boolean) {
  return !isSalesView && Boolean(canEditSilverPrice ?? canEdit)
}

export function shouldFollowActiveSilverPrice(followsActivePrice: boolean | undefined, source: 'auto' | 'manual') {
  return (followsActivePrice ?? source === 'auto') && source === 'auto'
}

export function displayedSilverPrice(value: string, source: 'auto' | 'manual', activePrice: string, followsActivePrice?: boolean) {
  if (value) return value
  return shouldFollowActiveSilverPrice(followsActivePrice, source) ? activePrice : ''
}

export function pricingInputClass(canEdit: boolean) {
  return `h-10 w-full rounded-md border border-border px-3 text-sm text-ink outline-none ${canEdit ? 'bg-white focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover' : 'cursor-default bg-surface-muted'}`
}

export function parseQuoteLinks(value: string | null | undefined): string[] {
  const raw = (value ?? '').trim()
  if (!raw) return []
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) return parsed.flatMap((item) => typeof item === 'string' && item.trim() ? [item.trim()] : [])
    } catch {
      /* fall through to delimiter split */
    }
  }
  return raw.split(/[\n,，]+/).map((item) => item.trim()).filter(Boolean)
}

export function serializeQuoteLinks(links: string[]): string {
  if (links.length <= 1) return links[0] ?? ''
  return JSON.stringify(links)
}
