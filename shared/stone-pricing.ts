/** Keep editable stone units and amount calculations on the same classification. */
export function stonePricingType(description: string) {
  if (description.includes('锆石')) return '锆石';
  if (description.includes('莫桑')) return '莫桑';
  if (description.includes('天然')) return '天然钻';
  if (description.includes('培育')) return '培育钻';
  return '其他';
}
