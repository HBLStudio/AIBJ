export const urgentListRowClass = 'bg-danger-surface hover:bg-[#ffeee8]'
export const urgentListRowSelectedClass = 'bg-[#fde8e1] hover:bg-[#fce0d7]'
export const urgentListActionClass = 'bg-danger-surface group-hover:bg-[#ffeee8]'
export const urgentListActionSelectedClass = 'bg-[#fde8e1] group-hover:bg-[#fce0d7]'
export const urgentListAccentClass = 'border-l-[3px] border-l-[#d46a54]'

export function urgentListRowTone(input: { urgent: boolean; selected: boolean }): { row: string; action: string } | null {
  if (!input.urgent) return null
  if (input.selected) {
    return { row: urgentListRowSelectedClass, action: urgentListActionSelectedClass }
  }
  return { row: urgentListRowClass, action: urgentListActionClass }
}
