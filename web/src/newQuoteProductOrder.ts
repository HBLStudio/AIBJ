export type ProductDropTarget = { id: string; after: boolean }

export function reorderProducts<T extends { id: string }>(products: T[], sourceId: string, target: ProductDropTarget): T[] {
  const sourceIndex = products.findIndex((product) => product.id === sourceId)
  const targetIndex = products.findIndex((product) => product.id === target.id)
  if (sourceIndex < 0 || targetIndex < 0 || sourceId === target.id) return products
  const insertIndex = targetIndex + (target.after ? 1 : 0) - (sourceIndex < targetIndex ? 1 : 0)
  if (insertIndex === sourceIndex) return products
  const next = products.slice()
  const [source] = next.splice(sourceIndex, 1)
  next.splice(insertIndex, 0, source)
  return next
}

export function productSortScrollStep(pointerY: number, top: number, bottom: number) {
  if (pointerY < top || pointerY > bottom) return 0
  const edge = Math.min(48, (bottom - top) / 3)
  if (edge <= 0) return 0
  if (pointerY < top + edge) return -Math.ceil(14 * (top + edge - pointerY) / edge)
  if (pointerY > bottom - edge) return Math.ceil(14 * (pointerY - bottom + edge) / edge)
  return 0
}
