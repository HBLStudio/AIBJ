import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import type { LucideIcon } from 'lucide-react'

export type UiButtonVariant = 'primary' | 'secondary' | 'warning' | 'danger'
export type UiButtonSize = 'sm' | 'md' | 'lg'

const sizeClass: Record<UiButtonSize, string> = {
  sm: 'h-8 px-2.5 text-xs',
  md: 'h-9 px-3 text-sm',
  lg: 'h-10 px-4 text-sm',
}

const baseClass = 'inline-flex items-center justify-center gap-1.5 rounded-control transition-[color,background-color,border-color,transform] duration-150 active:not-disabled:scale-[0.985] disabled:cursor-not-allowed'

const variantClass: Record<UiButtonVariant, string> = {
  primary: `${baseClass} bg-brand font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-50`,
  secondary: `${baseClass} border border-border-strong bg-surface font-medium text-ink disabled:border-border disabled:text-muted disabled:hover:bg-surface hover:bg-surface-muted`,
  warning: `${baseClass} border border-warning-border bg-surface font-medium text-warning disabled:border-border disabled:text-muted disabled:hover:bg-surface hover:bg-warning-surface`,
  danger: `${baseClass} border border-danger-border bg-surface font-medium text-danger disabled:border-border disabled:text-muted disabled:hover:bg-surface hover:bg-danger-surface`,
}

export function uiButtonClass(variant: UiButtonVariant, extra?: string, size: UiButtonSize = 'md') {
  const classes = `${variantClass[variant]} ${sizeClass[size]}`
  return extra ? `${classes} ${extra}` : classes
}

export function UiButton({
  variant = 'secondary',
  icon: Icon,
  iconSize = 14,
  className,
  size = 'md',
  type = 'button',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: UiButtonVariant
  size?: UiButtonSize
  icon?: LucideIcon
  iconSize?: number
  children?: ReactNode
  ref?: Ref<HTMLButtonElement>
}) {
  return (
    <button type={type} className={uiButtonClass(variant, className, size)} {...props}>
      {Icon ? <Icon size={iconSize} aria-hidden="true" /> : null}
      {children}
    </button>
  )
}
