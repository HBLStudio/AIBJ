import { useId, type ReactNode } from 'react'
import {
  setAutoSaveDetailEdits,
  setOpenLegacyRecordsInDialog,
  setOpenRecordsInNewTab,
  setSelectOnlyFromCheckboxColumn,
  setUseGridCreateForms,
  setWorkspaceActionMode,
  useOperationSettings,
} from './operationSettings'
import { CheckCircle2, FilePlus2, Monitor, Mouse, PanelTop, Save, SlidersHorizontal } from 'lucide-react'
import './referenceWorkspace.css'
import { WpsImageSettings } from './WpsImageSettings'
import { WorkspaceFilterModeSettings } from './WorkspaceFilterModeSettings'
import { useWorkspaceFilterInteractionMode } from './workspaceFilterMode'

export function OperationSettingsPage() {
  const settings = useOperationSettings()
  const [filterInteractionMode, setFilterInteractionMode] = useWorkspaceFilterInteractionMode()
  const actionModeName = useId()

  return <div data-reference-page className="operation-settings-page mx-auto w-full max-w-4xl pb-8">
    <header className="pb-2">
      <div className="flex items-start justify-between gap-4">
        <div><h1 className="text-xl font-semibold text-ink-strong">个人设置</h1><p className="mt-1 text-sm text-muted">个人偏好保存在当前浏览器，图片助手在本机单独管理。</p></div>
        <div className="inline-flex shrink-0 items-center gap-1.5 rounded-control bg-brand-surface px-2.5 py-1.5 text-xs font-medium text-brand"><CheckCircle2 size={14} aria-hidden="true" /><span className="hidden sm:inline">偏好</span>已自动保存</div>
      </div>
    </header>

    <section aria-label="当前配置" className="mt-3">
      <div className="flex flex-wrap items-center gap-2"><span className="mr-1 text-xs font-medium text-muted">当前配置</span><span className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-brand-surface px-2.5 py-1 text-xs font-medium text-brand">操作方式：{settings.workspaceActionMode === 'context-menu' ? '右键菜单' : '点击按钮'}</span><span className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-brand-surface px-2.5 py-1 text-xs font-medium text-brand">筛选模式：{filterInteractionMode === 'multidimensional' ? '多维表格' : '表头筛选'}</span><StatusChip label="新版表格" enabled={settings.useGridCreateForms} /><StatusChip label="新标签页" enabled={settings.openRecordsInNewTab} /><StatusChip label="自动保存" enabled={settings.autoSaveDetailEdits} /></div>
    </section>

    <div className="mt-5 space-y-4">
      <SettingsSection icon={Mouse} title="列表操作方式" description="适用于报价管理、生产管理、工费管理和合同管理。">
        <fieldset className="grid gap-2 py-4 sm:grid-cols-2" aria-label="列表操作方式">
          {([
            ['buttons', '点击按钮', '在列表顶部和行尾点击操作按钮。'],
            ['context-menu', '右键菜单', '右键点击列表，也可点击「右键菜单」或单据行号。'],
          ] as const).map(([value, label, description]) => <label key={value} className={`flex cursor-pointer items-start gap-2 rounded-control border px-3 py-2 focus-within:ring-2 focus-within:ring-brand ${settings.workspaceActionMode === value ? 'border-brand bg-brand-surface text-brand' : 'border-border text-muted'}`}>
            <input type="radio" name={actionModeName} aria-label={label} checked={settings.workspaceActionMode === value} onChange={() => setWorkspaceActionMode(value)} className="mt-1 shrink-0 accent-brand" />
            <span><span className="block text-sm font-medium">{label}</span><span className="mt-0.5 block text-xs leading-5 text-muted">{description}</span></span>
          </label>)}
        </fieldset>
      </SettingsSection>
      <SettingsSection icon={SlidersHorizontal} title="列表筛选与排序" description="适用于报价管理、生产管理、工费管理、合同管理和基础数据；切换后保留当前列表条件。">
        <div className="py-4"><WorkspaceFilterModeSettings mode={filterInteractionMode} onChange={setFilterInteractionMode} /></div>
      </SettingsSection>

      <SettingsSection icon={FilePlus2} title="新建表格体验" description="选择新建报价的录入方式；生产单和工费单始终使用表格创建。">
        <SettingToggle label="使用新版表格创建报价" description="仅适用于新建报价。支持直接粘贴和编辑表格；关闭后使用原有图片/Excel 导入方式。" checked={settings.useGridCreateForms} onChange={setUseGridCreateForms} />
      </SettingsSection>

      <SettingsSection icon={PanelTop} title="记录打开与选择" description="设置点击记录和勾选列表时的行为。">
        <SettingToggle label="新标签页打开记录" description="列表行、记录 ID 和关联报价按此打开。" checked={settings.openRecordsInNewTab} onChange={setOpenRecordsInNewTab} />
        <SettingToggle label="弹窗内打开旧系统记录" description="点击旧系统 ID 时在当前页查看。" checked={settings.openLegacyRecordsInDialog} onChange={setOpenLegacyRecordsInDialog} />
        <SettingToggle label="仅勾选列切换选中" description="适用于支持行选择的列表，不含当前合同表格。开启后点击行打开详情；关闭后单击行切换选中，双击或按 Enter 打开详情。" checked={settings.selectOnlyFromCheckboxColumn} onChange={setSelectOnlyFromCheckboxColumn} />
      </SettingsSection>

      <SettingsSection icon={Save} title="详情编辑" description="控制报价和工费详情的保存方式。">
        <SettingToggle label="详情自动保存" description="仅适用于报价和工费详情。修改后短暂停顿会自动写入；关闭后需点击保存或按 Ctrl+S。" checked={settings.autoSaveDetailEdits} onChange={setAutoSaveDetailEdits} />
      </SettingsSection>
      <WpsImageSettings />
    </div>
    <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-muted"><Monitor size={14} className="mt-0.5 shrink-0" aria-hidden="true" />操作偏好保存在当前浏览器；图片助手的启动和网站信任保存在本机助手中。</p>
  </div>
}

function SettingsSection({ icon: Icon, title, description, children }: { icon: typeof FilePlus2; title: string; description: string; children: ReactNode }) {
  return <section className="rounded-card border border-border bg-surface px-4 sm:px-6"><div className="flex items-start gap-3 border-b border-border py-4"><div className="grid size-8 shrink-0 place-items-center rounded-control bg-brand-surface text-brand"><Icon size={17} aria-hidden="true" /></div><div><h2 className="text-base font-semibold text-ink-strong">{title}</h2><p className="mt-0.5 text-xs leading-5 text-muted">{description}</p></div></div><div className="divide-y divide-border">{children}</div></section>
}

function SettingToggle({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className="relative flex cursor-pointer items-center justify-between gap-4 py-4 transition-colors hover:bg-surface-muted focus-within:rounded-control focus-within:ring-2 focus-within:ring-focus"><span className="min-w-0"><span className="block text-sm font-medium text-ink">{label}</span><span className="mt-1 block text-xs leading-5 text-muted">{description}</span></span><span className="flex shrink-0 flex-col-reverse items-center gap-1.5 sm:flex-row sm:gap-3"><span className={`text-xs font-medium ${checked ? 'text-brand' : 'text-muted'}`}>{checked ? '已开启' : '未开启'}</span><span aria-hidden="true" className={`relative h-6 w-10 rounded-full p-1 transition-colors ${checked ? 'bg-brand' : 'bg-[#cbd1ca]'}`}><span className={`block size-4 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none ${checked ? 'translate-x-4' : ''}`} /></span></span><input type="checkbox" aria-label={label} checked={checked} onChange={(event) => onChange(event.target.checked)} className="absolute inset-0 z-10 size-full cursor-pointer opacity-0" /></label>
}

function StatusChip({ label, enabled }: { label: string; enabled: boolean }) {
  return <span className="inline-flex items-center gap-1.5 rounded-control bg-surface px-2 py-1 text-xs text-muted"><span aria-hidden="true" className={`size-1.5 rounded-full ${enabled ? 'bg-brand' : 'bg-[#cbd1ca]'}`} />{label} · {enabled ? '已开启' : '未开启'}</span>
}
