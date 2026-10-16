import { useEffect, useRef, type RefObject } from 'react'
import { normalizeMaterial, normalizeStyle } from '../../shared/quote-product-options'
import { clipboardImageFiles } from './quoteProductImages'

export type FieldSelectClipboardOption = { value: string; label: string }

export function fieldSelectCopyText(value: string) {
  const text = value.trim()
  return text || null
}

export function fieldSelectClipboardPlainText(data: DataTransfer | null) {
  if (!data) return null
  const text = data.getData('text/plain').trim()
  return text || null
}

export function matchFieldSelectClipboard(text: string, options: readonly string[]) {
  const trimmed = text.trim()
  if (!trimmed || !options.length) return null
  const allowed = new Set(options)
  if (allowed.has(trimmed)) return trimmed
  const lower = trimmed.toLowerCase()
  const caseInsensitive = options.find((option) => option.toLowerCase() === lower)
  if (caseInsensitive) return caseInsensitive
  const material = normalizeMaterial(trimmed)
  if (material && allowed.has(material)) return material
  const style = normalizeStyle(trimmed)
  if (style && allowed.has(style)) return style
  return null
}

export function filterFieldSelectItems<T extends FieldSelectClipboardOption>(items: readonly T[], query: string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...items]
  return items.filter((item) => item.label.toLowerCase().includes(needle) || item.value.toLowerCase().includes(needle))
}

function isLaidOut(element: Element) {
  return element.getClientRects().length > 0
}

export function isFieldSelectClipboardBlockedByModal(
  fieldRoot: Node | null,
  modals: Array<{ contains(node: Node): boolean }>,
) {
  if (!fieldRoot) return false
  return modals.some((modal) => !modal.contains(fieldRoot))
}

function hasBlockingAriaModal(fieldRoot: Element | null) {
  return isFieldSelectClipboardBlockedByModal(
    fieldRoot,
    [...document.querySelectorAll('[aria-modal="true"]')].filter(isLaidOut),
  )
}

export function isFieldSelectPointerOver(roots: Array<{ matches?(selector: string): boolean } | null | undefined>) {
  return roots.some((root) => Boolean(root?.matches?.(':hover')))
}

export function useFieldSelectClipboard({
  enabled,
  disabled,
  value,
  options,
  rootRef,
  menuRef,
  ignoreTargetRef,
  onChange,
}: {
  enabled: boolean
  disabled: boolean
  value: string
  options: readonly string[]
  rootRef: RefObject<HTMLElement | null>
  menuRef: RefObject<HTMLElement | null>
  ignoreTargetRef?: RefObject<HTMLElement | null>
  onChange: (value: string) => void
}) {
  const disabledRef = useRef(disabled)
  const valueRef = useRef(value)
  const optionsRef = useRef(options)
  const onChangeRef = useRef(onChange)
  disabledRef.current = disabled
  valueRef.current = value
  optionsRef.current = options
  onChangeRef.current = onChange

  useEffect(() => {
    if (!enabled) return
    const root = rootRef.current
    if (!root) return
    const hoverRoot = root.closest('label') ?? root
    const hovering = () => isFieldSelectPointerOver([hoverRoot, menuRef.current])
    const shouldIgnore = (target: EventTarget | null) => {
      const ignore = ignoreTargetRef?.current
      return Boolean(ignore && target instanceof Node && ignore.contains(target))
    }
    const blocked = () => hasBlockingAriaModal(hoverRoot)

    const onCopy = (event: ClipboardEvent) => {
      if (!hovering() || event.defaultPrevented || shouldIgnore(event.target) || blocked()) return
      const text = fieldSelectCopyText(valueRef.current)
      if (!text) return
      event.preventDefault()
      event.clipboardData?.setData('text/plain', text)
    }

    const onPaste = (event: ClipboardEvent) => {
      if (!hovering() || disabledRef.current || event.defaultPrevented || shouldIgnore(event.target) || blocked()) return
      if (clipboardImageFiles(event.clipboardData).length) return
      const matched = matchFieldSelectClipboard(fieldSelectClipboardPlainText(event.clipboardData) ?? '', optionsRef.current)
      if (!matched) return
      event.preventDefault()
      if (matched !== valueRef.current) onChangeRef.current(matched)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!hovering() || event.defaultPrevented || event.isComposing || shouldIgnore(event.target) || blocked()) return
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      if (event.key !== 'c' && event.key !== 'C') return
      const text = fieldSelectCopyText(valueRef.current)
      if (!text) return
      event.preventDefault()
      void navigator.clipboard?.writeText(text).catch(() => undefined)
    }

    window.addEventListener('copy', onCopy, true)
    window.addEventListener('paste', onPaste, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('copy', onCopy, true)
      window.removeEventListener('paste', onPaste, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [enabled, ignoreTargetRef, menuRef, rootRef])
}
