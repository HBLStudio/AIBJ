import type { ButtonHTMLAttributes, ComponentProps } from 'react'
import { UiButton } from './UiButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

export function WorkspaceActionButton({ icon: Icon, iconSize = 16, variant, size, className, children, onClick, ...props }: ComponentProps<typeof UiButton>) {
  const menu = useWorkspaceActionMenu()
  if (!menu) return <UiButton icon={Icon} iconSize={iconSize} variant={variant} size={size} className={className} onClick={onClick} {...props}>{children}</UiButton>
  return <button {...props} type="button" role="menuitem" tabIndex={-1} className="workspace-menu-item" data-danger={variant === 'danger' || undefined} data-warning={variant === 'warning' || undefined} onClick={(event) => {
    menu.close(true)
    onClick?.(event)
  }}>{Icon && <Icon size={iconSize} className="shrink-0" aria-hidden="true" />}{children}</button>
}

export function WorkspaceIconAction({ menuLabel, danger = false, warning = false, children, onClick, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { menuLabel: string; danger?: boolean; warning?: boolean }) {
  const menu = useWorkspaceActionMenu()
  if (!menu) return <button type="button" onClick={onClick} {...props}>{children}</button>
  return <button {...props} type="button" aria-label={undefined} role="menuitem" tabIndex={-1} className="workspace-menu-item" data-danger={danger || undefined} data-warning={warning || undefined} onClick={(event) => {
    menu.close(true)
    onClick?.(event)
  }}>{children}<span>{menuLabel}</span></button>
}
