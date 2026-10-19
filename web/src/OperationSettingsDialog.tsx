import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Settings, X } from 'lucide-react'
import {
  setAutoSaveDetailEdits,
  setListHorizontalScrollbarPosition,
  setListPageVerticalScroll,
  setOpenRecordsInNewTab,
  setOpenLegacyRecordsInDialog,
  setSelectOnlyFromCheckboxColumn,
  useOperationSettings,
  type ListHorizontalScrollbarPosition,
} from './operationSettings'

export function OperationSettingsButton({
  open,
  onOpenChange,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
} = {}) {
  const [internalOpen, setInternalOpen] = useState(false)
  const visible = open ?? internalOpen
  const setVisible = useCallback((value: boolean) => {
    setInternalOpen(value)
    onOpenChange?.(value)
  }, [onOpenChange])
  const settings = useOperationSettings()
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!visible) return
    closeRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setVisible(false) }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [setVisible, visible])

  return (
    <div data-header-popover className="relative">
      <button
        type="button"
        aria-label="操作设置"
        aria-expanded={visible}
        title="操作设置"
        onClick={() => setVisible(!visible)}
        className="relative grid size-10 place-items-center rounded-lg border border-[#d7ddd5] bg-white text-[#52605a] hover:border-[#8fbcb0] hover:text-[#087f68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8fbcb0]"
      >
        <Settings size={18} />
      </button>
      {visible && typeof document !== 'undefined' && createPortal(
        <div
          data-header-popover
          className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4"
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setVisible(false) }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="operation-settings-title"
            className="ui-dialog w-full max-w-md overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl shadow-[#17352b]/20"
          >
            <header className="flex items-center justify-between border-b border-[#edf1f2] px-5 py-4">
              <h2 id="operation-settings-title" className="text-base font-semibold text-[#2a3c45]">操作设置</h2>
              <button
                ref={closeRef}
                type="button"
                aria-label="关闭操作设置"
                title="关闭"
                onClick={() => setVisible(false)}
                className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"
              >
                <X size={17} />
              </button>
            </header>
            <div className="space-y-2 px-5 py-5">
              <p className="text-xs leading-5 text-[#607078]">这些选项保存在当前浏览器，换设备后需要再设一次。</p>
              <SettingToggle
                label="新标签页打开记录"
                description="列表点行、记录 ID 和工费关联报价按此打开。关闭后在当前页打开。"
                checked={settings.openRecordsInNewTab}
                onChange={setOpenRecordsInNewTab}
              />
              <SettingToggle
                label="弹窗内打开旧系统记录"
                description="开启后，点击报价列表中的旧报价 ID 会在当前页面的大弹窗中查看旧系统报价。关闭后在新标签页打开。"
                checked={settings.openLegacyRecordsInDialog}
                onChange={setOpenLegacyRecordsInDialog}
              />
              <SettingToggle
                label="仅勾选列切换选中"
                description="三个列表只有勾选列（含空白处）切换选中，点行仍打开详情。关闭后，单击行勾选或取消勾选；双击或键盘 Enter 打开详情。"
                checked={settings.selectOnlyFromCheckboxColumn}
                onChange={setSelectOnlyFromCheckboxColumn}
              />
              <SettingToggle
                label="列表页面竖向滚动"
                description="三个列表由页面上下滚动，表格内不再出现竖向滚动条；指针在表格上滚轮仍滚动页面。关闭后，表格占满剩余视口，在表格内竖向滚动，横向滚动条在表格底部。"
                checked={settings.listPageVerticalScroll}
                onChange={setListPageVerticalScroll}
              />
              {settings.listPageVerticalScroll && (
                <fieldset className="rounded-lg border border-[#dce5e6] bg-[#fbfcfc] px-3 py-3">
                  <legend className="px-1 text-sm font-medium text-[#2a3c45]">横向滚动条位置</legend>
                  <p className="mt-1 text-xs leading-5 text-[#607078]">默认在表头上方。可改为表格底部。</p>
                  <div className="mt-2 flex gap-4">
                    <ScrollbarPositionOption
                      value="top"
                      label="顶部"
                      checked={settings.listHorizontalScrollbarPosition === 'top'}
                      onChange={setListHorizontalScrollbarPosition}
                    />
                    <ScrollbarPositionOption
                      value="bottom"
                      label="底部"
                      checked={settings.listHorizontalScrollbarPosition === 'bottom'}
                      onChange={setListHorizontalScrollbarPosition}
                    />
                  </div>
                </fieldset>
              )}
              <SettingToggle
                label="详情自动保存"
                description="打开后，珠宝报价和工费详情每次修改会在短暂停顿后自动写入。关闭后仍需点保存或按 Ctrl+S。从其他报价同步仍要再点保存。"
                checked={settings.autoSaveDetailEdits}
                onChange={setAutoSaveDetailEdits}
              />
            </div>
          </section>
        </div>,
        document.body,
      )}
    </div>
  )
}

function SettingToggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[#dce5e6] bg-[#fbfcfc] px-3 py-3 hover:border-[#b9d8cf]">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-4 accent-[#087f68]"
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[#2a3c45]">{label}</span>
        <span className="mt-1 block text-xs leading-5 text-[#607078]">{description}</span>
      </span>
    </label>
  )
}

function ScrollbarPositionOption({
  value,
  label,
  checked,
  onChange,
}: {
  value: ListHorizontalScrollbarPosition
  label: string
  checked: boolean
  onChange: (value: ListHorizontalScrollbarPosition) => void
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-[#2a3c45]">
      <input
        type="radio"
        name="list-horizontal-scrollbar-position"
        aria-label={label}
        value={value}
        checked={checked}
        onChange={() => onChange(value)}
        className="size-4 accent-[#087f68]"
      />
      {label}
    </label>
  )
}
