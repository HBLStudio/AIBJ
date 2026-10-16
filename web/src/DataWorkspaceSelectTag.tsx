import { dataWorkspaceSelectTone } from './dataWorkspaceSelect'

export function DataWorkspaceSelectTag({ value }: { value: string }) {
  return (
    <span
      data-select-option={value}
      title={value}
      className={`inline-flex max-w-full truncate rounded px-1.5 py-[3px] text-xs font-medium leading-4 ${dataWorkspaceSelectTone(value)}`}
    >
      {value}
    </span>
  )
}
