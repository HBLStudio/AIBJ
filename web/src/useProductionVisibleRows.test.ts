import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as windowCalculation from './productionVisibleRows'
import type { useProductionVisibleRows } from './useProductionVisibleRows'

type Input = Parameters<typeof useProductionVisibleRows>[0]
type Range = ReturnType<typeof useProductionVisibleRows>
type Slot = { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }

class DomEvents extends EventTarget {
  override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: EventListenerOptions | boolean) {
    // Node's EventTarget does not match capture listeners when removal uses the
    // browser-supported boolean overload. Normalize only the test host.
    super.removeEventListener(type, listener, typeof options === 'boolean' ? { capture: options } : options)
  }
}

// Execute the actual hook with a synchronous layout-effect host. No browser is
// started: DOM geometry and subscription counts are the controlled boundary.
function mountHook() {
  const slots: Slot[] = []
  let cursor = 0
  let dirty = false
  let effects: Array<() => void> = []
  let input: Input = {
    records: Array.from({ length: 50 }, (_, i) => ({ id: String(i) })),
    pageSize: 50, layoutKey: 'initial', needsCompleteRows: false,
  }
  let visible = input.records
  let scrollTop = 1600
  const heights = new Map(input.records.map(({ id }) => [id, 80]))
  const counts = { rowReads: 0, observers: 0, activeObservers: 0 }
  const commits: Range[] = []
  const frames = new Map<number, () => void>()
  let nextFrame = 0
  const same = (a?: readonly unknown[], b?: readonly unknown[]) =>
    Boolean(a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i])))
  const react = {
    useRef(value: unknown) {
      const slot = slots[cursor++] ??= { value: { current: value } }
      return slot.value
    },
    useState(initial: unknown) {
      const slot = slots[cursor++] ??= { value: typeof initial === 'function' ? initial() : initial }
      return [slot.value, (update: unknown) => {
        const next = typeof update === 'function' ? update(slot.value) : update
        if (!Object.is(next, slot.value)) { slot.value = next; dirty = true }
      }]
    },
    useMemo(create: () => unknown, deps: readonly unknown[]) {
      const slot = slots[cursor++] ??= {}
      if (!same(slot.deps, deps)) { slot.value = create(); slot.deps = deps }
      return slot.value
    },
    useLayoutEffect(effect: () => (() => void) | undefined, deps?: readonly unknown[]) {
      const slot = slots[cursor++] ??= {}
      if (!same(slot.deps, deps)) {
        effects.push(() => { slot.cleanup?.(); slot.cleanup = effect(); slot.deps = deps })
      }
    },
  }
  const scroller = {
    dataset: { pageVerticalScroll: 'true' }, clientTop: 0, clientHeight: 640, clientWidth: 1200,
    getBoundingClientRect: () => ({ top: 0 }),
  }
  const header = {
    getBoundingClientRect: () => ({ height: 40 }),
    querySelectorAll: () => [{ getBoundingClientRect: () => ({ width: scroller.clientWidth }) }],
  }
  const table = Object.assign(new DomEvents(), { tHead: header, closest: () => scroller })
  const body = Object.assign(new DomEvents(), {
    closest: () => table, contains: (target: unknown) => target === body,
    getBoundingClientRect: () => ({ top: -scrollTop }),
    querySelectorAll: () => visible.map(({ id }) => ({
      dataset: { productionRecord: id },
      getBoundingClientRect: () => { counts.rowReads++; return { height: heights.get(id)! } },
    })),
  })
  const doc = Object.assign(new DomEvents(), { activeElement: null as unknown })
  const win = Object.assign(new DomEvents(), { innerHeight: 640, getSelection: () => null })
  class Observer {
    constructor(_callback: () => void) { counts.observers++; counts.activeObservers++ }
    observe() {}
    disconnect() { counts.activeObservers-- }
  }
  const exports: { useProductionVisibleRows?: typeof useProductionVisibleRows } = {}
  const source = ts.transpileModule(readFileSync(new URL('./useProductionVisibleRows.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  runInNewContext(source, {
    exports, require: (id: string) => {
      if (id === 'react') return react
      if (id === 'react-dom') return { flushSync: (fn: () => void) => fn() }
      if (id === './productionVisibleRows') return windowCalculation
      throw new Error('Unexpected hook dependency: ' + id)
    },
    window: win, document: doc, ResizeObserver: Observer,
    requestAnimationFrame: (fn: () => void) => { frames.set(++nextFrame, fn); return nextFrame },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  })
  const render = (patch: Partial<Input> = {}) => {
    input = { ...input, ...patch }
    let result: Range
    let passes = 0
    do {
      assert.ok(++passes < 20, 'layout effects must settle')
      dirty = false; cursor = 0; effects = []
      result = exports.useProductionVisibleRows!(input)
      result.bodyRef.current = body as unknown as HTMLTableSectionElement
      visible = input.records.slice(result.start, result.end)
      commits.push(result)
      for (const effect of effects) effect()
    } while (dirty)
    return result
  }
  return {
    render, counts, heights, commits, scroller, body, doc, win,
    scroll(y: number) {
      scrollTop = y
      win.dispatchEvent(new Event('scroll'))
      for (const [id, fn] of frames) { frames.delete(id); fn() }
      return render()
    },
    dispose() { for (const slot of slots) slot.cleanup?.() },
  }
}

test('complete-row fallback skips all row scans and measurement subscriptions on repeated commits', (t) => {
  const host = mountHook()
  try {
    for (let i = 0; i < 4; i++) {
      const range = host.render({ needsCompleteRows: true })
      assert.equal(range.end - range.start, 50)
    }
    t.diagnostic(JSON.stringify(host.counts))
    assert.equal(host.counts.rowReads, 0, 'editing/draft/check fallback must not scan full rows')
    assert.equal(host.counts.observers, 0, 'fallback must not rebuild the measurement observer')
  } finally { host.dispose() }
})

test('resume first mounts all rows and remeasures changed heights and widths before trimming', () => {
  const host = mountHook()
  try {
    const initial = host.render()
    assert.equal(initial.end - initial.start, 16)
    host.render({ needsCompleteRows: true })
    const before = { ...host.counts }
    host.heights.set('0', 600)
    host.scroller.clientWidth = 900
    host.scroll(1600)
    host.render()
    assert.equal(host.counts.rowReads, before.rowReads, 'paused scroll/render must not measure')
    assert.equal(host.counts.activeObservers, 0)
    const nextCommit = host.commits.length
    const range = host.render({ needsCompleteRows: false })
    assert.equal(host.commits[nextCommit].end - host.commits[nextCommit].start, 50, 'old heights cannot trim the first resumed commit')
    // 600 + 49*80 total; row 13 contains y=1600, row 21 contains
    // y=2240. Four extra rows on either side give [9, 26).
    assert.equal(range.start, 9)
    assert.equal(range.end, 26)
    assert.equal(range.topPad, 1240)
    assert.equal(range.bottomPad, 1920)
    assert.ok(host.counts.rowReads >= before.rowReads + 50, 'resume measures every row')
    assert.equal(host.counts.activeObservers, 1)
  } finally { host.dispose() }
})

test('native focus and pointer fallbacks keep interaction listeners while measurements are paused', () => {
  const host = mountHook()
  try {
    host.render()
    for (const [start, end] of [['pointerdown', 'pointerup'], ['focusin', 'focusout']]) {
      host.doc.activeElement = start === 'focusin' ? host.body : null
      host.body.dispatchEvent(new Event(start))
      const before = host.counts.rowReads
      assert.equal(host.render().end, 50)
      assert.equal(host.counts.rowReads, before)
      host.doc.activeElement = null
      if (end === 'pointerup') host.win.dispatchEvent(new Event(end))
      else host.body.dispatchEvent(new Event(end))
      assert.ok(host.render().end < 50, 'interaction cleanup must resume windowing')
    }
  } finally { host.dispose() }
})
