import type { ComponentProps } from 'react'
import { productionStatusDisplayLabel } from '../../shared/production-workspace-views'
import { WorkspaceColumnFilterMenu } from './WorkspaceListControls'

// Keep API filter values canonical while presenting the same role names as the list.
export function ProductionColumnFilterMenu(props: ComponentProps<typeof WorkspaceColumnFilterMenu>) {
  if (props.field !== 'status') return <WorkspaceColumnFilterMenu {...props} />
  const options = props.meta?.options ?? []
  const rawByLabel = new Map(options.map((value) => [productionStatusDisplayLabel(value), value]))
  return <WorkspaceColumnFilterMenu
    {...props}
    meta={props.meta ? { ...props.meta, options: options.map((value) => productionStatusDisplayLabel(value)) } : undefined}
    selectedFilter={props.selectedFilter ? { ...props.selectedFilter, values: props.selectedFilter.values.map((value) => productionStatusDisplayLabel(value)) } : undefined}
    onFilter={(filter) => props.onFilter({ ...filter, values: filter.values.map((label) => rawByLabel.get(label) ?? label) })}
  />
}
