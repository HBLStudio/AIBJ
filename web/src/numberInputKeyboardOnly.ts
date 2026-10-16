type NumberInputLike = { tagName?: string; type?: string }

export function isHtmlNumberInput(target: EventTarget | null | NumberInputLike) {
  if (!target || typeof target !== 'object') return false
  const el = target as NumberInputLike
  return String(el.tagName).toUpperCase() === 'INPUT' && el.type === 'number'
}

export function shouldBlockNumberInputStepper(event: {
  type: string
  key?: string
  target: EventTarget | null | NumberInputLike
  activeElement?: EventTarget | null | NumberInputLike
}) {
  if (!isHtmlNumberInput(event.target)) return false
  if (event.type === 'wheel') return event.activeElement === event.target
  if (event.type === 'keydown') return event.key === 'ArrowUp' || event.key === 'ArrowDown'
  return false
}

export function installNumberInputKeyboardOnly(target: Document = document) {
  const onWheel = (event: WheelEvent) => {
    if (shouldBlockNumberInputStepper({ type: 'wheel', target: event.target, activeElement: target.activeElement })) {
      event.preventDefault()
    }
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (shouldBlockNumberInputStepper({ type: 'keydown', key: event.key, target: event.target })) {
      event.preventDefault()
    }
  }
  target.addEventListener('wheel', onWheel, { capture: true, passive: false })
  target.addEventListener('keydown', onKeyDown, { capture: true })
}
