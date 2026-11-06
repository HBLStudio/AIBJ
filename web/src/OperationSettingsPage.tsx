import type { ReactNode } from 'react'
import {
  setAutoSaveDetailEdits,
  setOpenLegacyRecordsInDialog,
  setOpenRecordsInNewTab,
  setSelectOnlyFromCheckboxColumn,
  setUseGridCreateForms,
  useOperationSettings,
} from './operationSettings'
import { FilePlus2, PanelTop, Save, Settings2 } from 'lucide-react'

export function OperationSettingsPage() {
  const settings = useOperationSettings()

  return <div className="mx-auto w-full max-w-4xl pb-8">
    <header className="border-b border-border pb-4">
      <div className="flex items-start justify-between gap-4">
        <div><h1 className="text-xl font-semibold text-ink-strong">操作设置</h1><p className="mt-1 text-sm text-muted">设置保存在当前浏览器，换设备后需要重新设置。</p></div>
        <div className="hidden items-center gap-1.5 rounded-control border border-brand/30 bg-brand-surface px-2.5 py-1.5 text-xs font-medium text-brand sm:flex"><Settings2 size={14} />已自动保存</div>
      </div>
    </header>

    <section aria-label="当前配置" className="mt-4 rounded-card border border-border bg-surface-muted px-4 py-3">
      <div className="flex flex-wrap items-center gap-2"><span className="mr-1 text-xs font-medium text-muted">当前配置</span><StatusChip label="新版表格" enabled={settings.useGridCreateForms} /><StatusChip label="新标签页" enabled={settings.openRecordsInNewTab} /><StatusChip label="自动保存" enabled={settings.autoSaveDetailEdits} /></div>
    </section>

    <div className="mt-5 space-y-4">
      <SettingsSection icon={FilePlus2} title="新建表格体验" description="选择新建报价的录入方式；生产单和工费单始终使用表格创建。">
        <SettingToggle label="使用新版表格创建报价" description="仅适用于新建报价。支持直接粘贴和编辑表格；关闭后使用原有图片/Excel 导入方式。" checked={settings.useGridCreateForms} onChange={setUseGridCreateForms} />
      </SettingsSection>

      <SettingsSection icon={PanelTop} title="记录打开与选择" description="设置点击记录和勾选列表时的行为。">
        <div className="grid gap-3 lg:grid-cols-2">
          <SettingToggle label="新标签页打开记录" description="列表行、记录 ID 和关联报价按此打开。" checked={settings.openRecordsInNewTab} onChange={setOpenRecordsInNewTab} />
          <SettingToggle label="弹窗内打开旧系统记录" description="点击旧系统 ID 时在当前页查看。" checked={settings.openLegacyRecordsInDialog} onChange={setOpenLegacyRecordsInDialog} />
        </div>
        <SettingToggle label="仅勾选列切换选中" description="适用于支持行选择的列表，不含当前合同表格。开启后点击行打开详情；关闭后单击行切换选中，双击或按 Enter 打开详情。" checked={settings.selectOnlyFromCheckboxColumn} onChange={setSelectOnlyFromCheckboxColumn} />
      </SettingsSection>

      <SettingsSection icon={Save} title="详情编辑" description="控制报价和工费详情的保存方式。">
        <SettingToggle label="详情自动保存" description="仅适用于报价和工费详情。修改后短暂停顿会自动写入；关闭后需点击保存或按 Ctrl+S。" checked={settings.autoSaveDetailEdits} onChange={setAutoSaveDetailEdits} />
      </SettingsSection>
    </div>
  </div>
}

function SettingsSection({ icon: Icon, title, description, children }: { icon: typeof FilePlus2; title: string; description: string; children: ReactNode }) {
  return <section className="rounded-panel border border-border bg-surface p-4 shadow-card sm:p-5"><div className="mb-3 flex items-start gap-3"><div className="grid size-8 shrink-0 place-items-center rounded-control bg-brand-surface text-brand"><Icon size={17} /></div><div><h2 className="text-base font-semibold text-ink-strong">{title}</h2><p className="mt-0.5 text-xs leading-5 text-muted">{description}</p></div></div><div className="space-y-3">{children}</div></section>
}

function SettingToggle({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className={`relative flex cursor-pointer items-center justify-between gap-4 rounded-card border p-3.5 transition focus-within:ring-2 focus-within:ring-focus ${checked ? 'border-brand/45 bg-brand-surface/35' : 'border-border bg-surface hover:border-brand/35'}`}><span className="min-w-0"><span className="block text-sm font-medium text-ink">{label}</span><span className="mt-0.5 block text-xs leading-5 text-muted">{description}</span></span><span className="flex shrink-0 items-center gap-2"><span className={`text-xs font-medium ${checked ? 'text-brand' : 'text-muted'}`}>{checked ? '已开启' : '未开启'}</span><span aria-hidden="true" className={`relative h-6 w-10 rounded-full p-1 transition ${checked ? 'bg-brand' : 'bg-border-strong'}`}><span className={`block size-4 rounded-full bg-white shadow-sm transition-transform ${checked ? 'translate-x-4' : ''}`} /></span></span><input type="checkbox" aria-label={label} checked={checked} onChange={(event) => onChange(event.target.checked)} className="absolute inset-0 z-10 size-full cursor-pointer opacity-0" /></label>
}

function StatusChip({ label, enabled, value }: { label: string; enabled?: boolean; value?: string }) {
  const active = value !== undefined || enabled === true
  return <span className={`rounded-full border px-2 py-1 text-[11px] ${active ? 'border-brand/30 bg-white font-medium text-brand' : 'border-border bg-white text-muted'}`}>{label} · {value ?? (enabled ? '已开启' : '未开启')}</span>
}
