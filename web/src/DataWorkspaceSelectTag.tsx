import { dataWorkspaceSelectTone } from './dataWorkspaceSelect'
import { HighlightedText } from './SearchHighlight'

export function DataWorkspaceSelectTag({ value, highlightField }: { value: string; highlightField?: string }) {
  return (
    <span
      data-select-option={value}
      title={value}
      className={`inline-flex max-w-full truncate rounded px-1.5 py-[3px] text-xs font-medium leading-4 ${dataWorkspaceSelectTone(value)}`}
    >
      {highlightField ? <HighlightedText text={value} field={highlightField} /> : value}
    </span>
  )
}
