import { useContext, type ButtonHTMLAttributes, type ComponentProps } from 'react'
import { UiButton } from './UiButton'
import { WorkspaceDropdownItemContext, useWorkspaceActionMenu } from './workspaceActionMenuContext'

export function WorkspaceActionButton({ icon: Icon, iconSize = 16, variant, size, className, children, onClick, ...props }: ComponentProps<typeof UiButton>) {
  const menu = useWorkspaceActionMenu()
  const closeDropdown = useContext(WorkspaceDropdownItemContext)
  if (!menu && !closeDropdown) return <UiButton icon={Icon} iconSize={iconSize} variant={variant} size={size} className={className} onClick={onClick} {...props}>{children}</UiButton>
  return <button {...props} type="button" role="menuitem" tabIndex={-1} className="workspace-menu-item" data-accent={variant === 'primary' || undefined} data-danger={variant === 'danger' || undefined} data-warning={variant === 'warning' || undefined} onClick={(event) => {
    if (menu) menu.close(true)
    else closeDropdown?.()
    onClick?.(event)
  }}>{Icon && <Icon size={iconSize} className="shrink-0" aria-hidden="true" />}<span className="workspace-menu-label">{children}</span></button>
}

export function WorkspaceIconAction({ menuLabel, accent = false, danger = false, warning = false, children, onClick, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { menuLabel: string; accent?: boolean; danger?: boolean; warning?: boolean }) {
  const menu = useWorkspaceActionMenu()
  const closeDropdown = useContext(WorkspaceDropdownItemContext)
  if (!menu && !closeDropdown) return <button type="button" onClick={onClick} {...props}>{children}</button>
  return <button {...props} type="button" aria-label={undefined} role="menuitem" tabIndex={-1} className="workspace-menu-item" data-accent={accent || undefined} data-danger={danger || undefined} data-warning={warning || undefined} onClick={(event) => {
    if (menu) menu.close(true)
    else closeDropdown?.()
    onClick?.(event)
  }}>{children}<span className="workspace-menu-label">{menuLabel}</span></button>
}
