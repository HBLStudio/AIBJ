import { useEffect, useRef, type RefObject } from 'react'

export function useProductionSelectionDismissal(tableRef: RefObject<HTMLDivElement | null>, onDismiss: (options: { preserveRows: boolean }) => void) {
  const latestDismiss = useRef(onDismiss)
  useEffect(() => { latestDismiss.current = onDismiss }, [onDismiss])
  useEffect(() => {
    let timer: number | undefined
    const dismissOutside = (event: MouseEvent) => {
      if (!event.isTrusted) return
      window.clearTimeout(timer)
      const target = event.target
      const table = tableRef.current?.querySelector('table')
      if (!(target instanceof Node) || !table || table.contains(target)) return
      if (target instanceof Element && target.closest('[data-field-select-menu]')) return
      const previewOwner = target instanceof Element ? target.closest<HTMLElement>('[data-production-paste-preview]')?.dataset.productionPastePreview : null
      if (previewOwner && Array.from(table.querySelectorAll<HTMLElement>('[data-production-record]')).some((row) => row.dataset.productionRecord === previewOwner)) return
      const inEditorMenu = [...table.querySelectorAll('[role="combobox"][aria-controls]')].some((control) => {
        const list = document.getElementById(control.getAttribute('aria-controls') ?? '')
        return (list?.closest('.ui-menu') ?? list)?.contains(target)
      })
      if (inEditorMenu) return
      const preserveRows = target instanceof Element && Boolean(target.closest('[data-workspace-pagination], [data-workspace-operation-category], [data-workspace-action-menu], [data-workspace-operation-menu], [data-production-action-menu-toggle], [data-production-preserve-rows], .ui-overlay'))
      // Let toolbar actions take their selection snapshot before it is cleared.
      timer = window.setTimeout(() => latestDismiss.current({ preserveRows }), 0)
    }
    document.addEventListener('click', dismissOutside, true)
    return () => { document.removeEventListener('click', dismissOutside, true); window.clearTimeout(timer) }
  }, [tableRef])
}
