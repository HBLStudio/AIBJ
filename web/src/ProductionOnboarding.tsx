import { ChevronLeft, ChevronRight, CircleHelp, Keyboard, Play, RotateCcw, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { uiButtonClass, UiButton } from './UiButton'
import { productionOnboardingModules, productionShortcutTips, type ProductionOnboardingModuleId } from './productionOnboardingModel'
import { useProductionOnboarding } from './useProductionOnboarding'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

type ProductionOnboardingProps = {
  unionId?: string | null
  ready: boolean
}

type ActiveTour = { moduleId: ProductionOnboardingModuleId; index: number }
type Rect = { top: number; left: number; right: number; bottom: number; width: number; height: number }

const moduleById = new Map(productionOnboardingModules.map((item) => [item.id, item]))

function rectForElement(element: Element | null): Rect | null {
  if (!(element instanceof HTMLElement)) return null
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  return { top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function TourOverlay({ active, onClose, onFinish, onNext, onPrev }: { active: ActiveTour; onClose: () => void; onFinish: () => void; onNext: () => void; onPrev: () => void }) {
  const module = moduleById.get(active.moduleId) ?? productionOnboardingModules[0]
  const step = module.steps[active.index] ?? module.steps[0]
  const key = `${module.id}:${active.index}`
  const dialogRef = useRef<HTMLElement>(null)
  const [targetRect, setTargetRect] = useState<Rect | null>(null)
  const [targetMissing, setTargetMissing] = useState(false)
  const skipped = useRef<string | null>(null)
  const skipTimer = useRef<number | null>(null)

  const advance = useCallback(() => {
    if (active.index >= module.steps.length - 1) onFinish()
    else onNext()
  }, [active.index, module.steps.length, onFinish, onNext])

  useEffect(() => {
    setTargetRect(null)
    setTargetMissing(false)
    skipped.current = null
    if (skipTimer.current !== null) window.clearTimeout(skipTimer.current)
    skipTimer.current = null
    let cancelled = false
    const resolve = () => {
      if (cancelled) return
      const element = document.querySelector(step.target)
      const rect = rectForElement(element)
      if (!element || !rect) {
        if (skipped.current !== key) {
          skipped.current = key
          skipTimer.current = window.setTimeout(() => {
            if (cancelled) return
            setTargetMissing(true)
            advance()
          }, 320)
        }
        return
      }
      if (skipTimer.current !== null) window.clearTimeout(skipTimer.current)
      skipTimer.current = null
      const htmlElement = element as HTMLElement
      const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
      htmlElement.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior })
      window.requestAnimationFrame(() => {
        if (!cancelled) setTargetRect(rectForElement(element))
      })
    }
    const raf = window.requestAnimationFrame(resolve)
    const mutation = new MutationObserver(resolve)
    mutation.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'disabled'] })
    return () => { cancelled = true; window.cancelAnimationFrame(raf); mutation.disconnect(); if (skipTimer.current !== null) window.clearTimeout(skipTimer.current); skipTimer.current = null }
  }, [advance, key, step.target])

  useEffect(() => {
    const update = () => {
      const element = document.querySelector(step.target)
      setTargetRect(rectForElement(element))
    }
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true) }
  }, [step.target])

  useEffect(() => {
    const focusDialog = () => dialogRef.current?.focus({ preventScroll: true })
    const focusable = () => Array.from(dialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
      const activeElement = document.activeElement
      const focusIsButton = activeElement instanceof HTMLButtonElement && dialogRef.current?.contains(activeElement)
      if (event.key === 'ArrowRight') { event.preventDefault(); advance() }
      if (event.key === 'Enter' && !focusIsButton) { event.preventDefault(); advance() }
      if (event.key === 'ArrowLeft' && active.index > 0) {
        event.preventDefault()
        onPrev()
      }
      if (event.key === 'Tab') {
        const items = focusable()
        if (!items.length) { event.preventDefault(); focusDialog(); return }
        const current = document.activeElement
        const index = items.indexOf(current as HTMLButtonElement)
        if (!dialogRef.current?.contains(current) || (!event.shiftKey && index === items.length - 1) || (event.shiftKey && index <= 0)) {
          event.preventDefault()
          items[event.shiftKey ? items.length - 1 : 0].focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    const focusFrame = window.requestAnimationFrame(focusDialog)
    return () => { document.removeEventListener('keydown', onKeyDown, true); window.cancelAnimationFrame(focusFrame) }
  }, [active.index, advance, key, onClose, onPrev])

  const cardStyle = useMemo<CSSProperties>(() => {
    if (!targetRect) return { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }
    const cardWidth = Math.min(360, window.innerWidth - 24)
    const estimatedHeight = 190
    const below = targetRect.bottom + 14
    const top = below + estimatedHeight <= window.innerHeight - 12 ? below : Math.max(12, targetRect.top - estimatedHeight - 14)
    const left = clamp(targetRect.left, 12, window.innerWidth - cardWidth - 12)
    return { left, top, width: cardWidth }
  }, [targetRect])

  const targetStyle = targetRect ? {
    top: Math.max(4, targetRect.top - 6),
    left: Math.max(4, targetRect.left - 6),
    width: Math.min(window.innerWidth - 8, targetRect.width + 12),
    height: Math.min(window.innerHeight - 8, targetRect.height + 12),
  } : null
  const padded = targetStyle ? { top: targetStyle.top, left: targetStyle.left, right: targetStyle.left + targetStyle.width, bottom: targetStyle.top + targetStyle.height } : null

  return createPortal(
    <div className="fixed inset-0 z-[120]" aria-label={`${module.label}引导`}>
      {padded ? <>
        <div aria-hidden="true" className="absolute inset-x-0 top-0 bg-[#17352b]/45" style={{ height: padded.top }} />
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 bg-[#17352b]/45" style={{ top: padded.bottom }} />
        <div aria-hidden="true" className="absolute left-0 bg-[#17352b]/45" style={{ top: padded.top, width: padded.left, height: padded.bottom - padded.top }} />
        <div aria-hidden="true" className="absolute right-0 bg-[#17352b]/45" style={{ top: padded.top, left: padded.right, height: padded.bottom - padded.top }} />
        <div aria-hidden="true" className="pointer-events-auto absolute rounded-lg border-2 border-[#d6fa72] shadow-[0_0_0_3px_rgba(8,127,104,0.35)]" style={targetStyle ?? undefined} />
      </> : <div aria-hidden="true" className="absolute inset-0 bg-[#17352b]/45" />}
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="production-onboarding-title" tabIndex={-1} className="ui-dialog fixed rounded-lg border border-[#dce5e6] bg-white p-4 text-[#2a3c45] shadow-2xl outline-none" style={cardStyle}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#087f68]">{module.label} · {active.index + 1}/{module.steps.length}</p>
            <h2 id="production-onboarding-title" className="mt-1 text-base font-semibold text-[#1f3038]">{step.title}</h2>
          </div>
          <button type="button" aria-label="退出操作引导" title="退出" onClick={onClose} className="grid size-7 shrink-0 place-items-center rounded-md text-[#607078] hover:bg-[#eef8f5] hover:text-[#087f68]"><X size={16} aria-hidden="true" /></button>
        </div>
        {targetMissing || !targetRect ? <p role="status" className="mt-2 text-xs text-[#607078]">正在定位相关控件…</p> : null}
        <p className="mt-2 text-sm leading-6 text-[#40525b]">{step.description}</p>
        <p className="mt-2 rounded-md bg-[#f5f8f7] px-2.5 py-2 text-xs leading-5 text-[#607078]"><span className="font-medium text-[#40525b]">怎么做：</span>{step.action}</p>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" onClick={onClose} className="text-xs text-[#607078] hover:text-[#087f68]">跳过本组</button>
          <div className="flex items-center gap-2">
            <button type="button" disabled={active.index === 0} onClick={onPrev} className={uiButtonClass('secondary', 'disabled:opacity-50', 'sm')}><ChevronLeft size={14} aria-hidden="true" />上一步</button>
            <button type="button" onClick={advance} className={uiButtonClass('primary', undefined, 'sm')}>{active.index === module.steps.length - 1 ? '完成' : '下一步'}{active.index < module.steps.length - 1 ? <ChevronRight size={14} aria-hidden="true" /> : null}</button>
          </div>
        </div>
      </section>
    </div>,
    document.body,
  )
}

export function ProductionOnboarding({ unionId = null, ready }: ProductionOnboardingProps) {
  const menu = useWorkspaceActionMenu()
  const menuExpanded = menu?.expanded
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [launcherOpen, setLauncherOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [active, setActive] = useState<ActiveTour | null>(null)
  const [replayNotice, setReplayNotice] = useState(false)
  const { inviteOpen, setInviteOpen, markStarted, dismissInvite, markCompleted } = useProductionOnboarding(unionId, ready)

  useEffect(() => {
    if (menuExpanded === false) { setLauncherOpen(false); setShortcutsOpen(false) }
  }, [menuExpanded])

  useEffect(() => {
    if (!launcherOpen && !shortcutsOpen) return
    const close = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) { setLauncherOpen(false); setShortcutsOpen(false) } }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setLauncherOpen(false); setShortcutsOpen(false); triggerRef.current?.focus() } }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', escape) }
  }, [launcherOpen, shortcutsOpen])

  const nextStep = useCallback(() => {
    setActive((current) => current ? { ...current, index: current.index + 1 } : current)
  }, [])

  const previousStep = useCallback(() => {
    setActive((current) => current && current.index > 0 ? { ...current, index: current.index - 1 } : current)
  }, [])

  const start = (moduleId: ProductionOnboardingModuleId) => {
    menu?.close(true)
    markStarted()
    setInviteOpen(false)
    setLauncherOpen(false)
    setShortcutsOpen(false)
    setReplayNotice(false)
    setActive({ moduleId, index: 0 })
  }

  const closeTour = useCallback(() => {
    setActive(null)
    markStarted()
    requestAnimationFrame(() => triggerRef.current?.focus())
  }, [markStarted])

  const finishTour = useCallback(() => {
    setActive(null)
    markCompleted()
    setReplayNotice(true)
    window.setTimeout(() => setReplayNotice(false), 2200)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }, [markCompleted])

  return <div ref={rootRef} className="relative shrink-0" data-production-onboarding="trigger">
    <button ref={triggerRef} type="button" role={menu ? 'menuitem' : undefined} tabIndex={menu ? -1 : undefined} data-production-action-menu-toggle={menu ? '' : undefined} aria-haspopup="menu" aria-expanded={launcherOpen} aria-label="操作引导" title="操作引导和快捷键" onClick={() => { setLauncherOpen((value) => !value); setInviteOpen(false) }} className={menu ? 'flex min-h-9 w-full items-center gap-2 rounded-control px-2.5 py-2 text-left text-sm font-medium text-ink hover:bg-brand-surface focus:bg-brand-surface' : uiButtonClass('secondary', 'cursor-pointer', 'md')}><CircleHelp size={menu ? 16 : 14} aria-hidden="true" />操作引导</button>
    {!menu && inviteOpen && <section role="dialog" aria-label="生产工作台快速上手" className="ui-menu absolute right-0 top-[calc(100%+8px)] z-[30] w-[min(350px,calc(100vw-24px))] rounded-lg border border-[#b9d8cf] bg-white p-4 shadow-xl shadow-[#17352b]/15">
      <div className="flex items-start gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#eef8f5] text-[#087f68]"><Play size={16} fill="currentColor" aria-hidden="true" /></span><div><h2 className="text-sm font-semibold text-[#1f3038]">生产工作台快速上手</h2><p className="mt-1 text-xs leading-5 text-[#607078]">用 1 分钟认识视图、搜索、表格处理和流程办理入口。</p></div></div>
      <div className="mt-4 flex justify-end gap-2"><UiButton size="sm" onClick={dismissInvite}>以后再说</UiButton><UiButton size="sm" variant="primary" onClick={() => start('quickstart')}>开始学习</UiButton></div>
    </section>}
    {replayNotice && <p role="status" className="absolute right-0 top-[calc(100%+8px)] z-[30] rounded-md border border-[#b9d8cf] bg-white px-3 py-2 text-xs text-[#087f68] shadow-lg">引导完成，可随时重新学习。</p>}
    {launcherOpen && <section role="menu" aria-label="选择操作引导" className="ui-menu absolute right-0 top-[calc(100%+8px)] z-[30] w-[min(320px,calc(100vw-24px))] rounded-lg border border-[#dce5e6] bg-white p-2 shadow-xl shadow-[#17352b]/15">
      <p className="px-2 py-1 text-xs text-[#607078]">按功能分组学习，需要时可重复打开。</p>
      {productionOnboardingModules.map((module) => <button key={module.id} type="button" role="menuitem" onClick={() => start(module.id)} className="mt-1 flex w-full items-start gap-3 rounded-md px-2 py-2.5 text-left hover:bg-[#eef8f5]"><span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded bg-[#f5f8f7] text-[#087f68]"><RotateCcw size={14} aria-hidden="true" /></span><span className="min-w-0"><span className="block text-sm font-medium text-[#2a3c45]">{module.label}</span><span className="mt-0.5 block text-xs leading-5 text-[#607078]">{module.description}</span></span></button>)}
      <button type="button" role="menuitem" onClick={() => { setLauncherOpen(false); setShortcutsOpen(true) }} className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm text-[#087f68] hover:bg-[#eef8f5]"><Keyboard size={15} aria-hidden="true" />快捷键速查</button>
    </section>}
    {shortcutsOpen && <section role="dialog" aria-label="生产工作台快捷键速查" className="ui-menu absolute right-0 top-[calc(100%+8px)] z-[30] w-[min(380px,calc(100vw-24px))] rounded-lg border border-[#dce5e6] bg-white p-4 shadow-xl shadow-[#17352b]/15"><div className="flex items-center justify-between gap-3"><h2 className="text-sm font-semibold text-[#1f3038]">快捷键速查</h2><button type="button" aria-label="关闭快捷键速查" onClick={() => { setShortcutsOpen(false); triggerRef.current?.focus() }} className="grid size-7 place-items-center rounded-md text-[#607078] hover:bg-[#eef8f5] hover:text-[#087f68]"><X size={16} aria-hidden="true" /></button></div><p className="mt-1 text-xs text-[#607078]">macOS 可将 Ctrl 替换为 ⌘。修改后仍需点击保存。</p><dl className="mt-3 divide-y divide-[#edf1f2]">{productionShortcutTips.map(([title, text]) => <div key={title} className="grid grid-cols-[5.5rem_1fr] gap-3 py-2 text-xs leading-5"><dt className="font-medium text-[#40525b]">{title}</dt><dd className="text-[#607078]">{text}</dd></div>)}</dl></section>}
    {active && <TourOverlay active={active} onClose={closeTour} onFinish={finishTour} onNext={nextStep} onPrev={previousStep} />}
  </div>
}

