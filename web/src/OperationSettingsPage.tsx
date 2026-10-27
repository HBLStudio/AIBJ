import {
  setAutoSaveDetailEdits,
  setListHorizontalScrollbarPosition,
  setListPageVerticalScroll,
  setOpenRecordsInNewTab,
  setOpenLegacyRecordsInDialog,
  setSelectOnlyFromCheckboxColumn,
  setUseGridCreateForms,
  setListDensity,
  useOperationSettings,
  type ListHorizontalScrollbarPosition,
} from './operationSettings'
import { WORKSPACE_LIST_DENSITIES } from './workspaceListDensity'

export function OperationSettingsPage() {
  const settings = useOperationSettings()
  return <div className="mx-auto w-full max-w-4xl space-y-6">
    <header className="border-b border-border pb-4"><h1 className="text-xl font-semibold text-ink-strong">操作设置</h1><p className="mt-1 text-sm text-muted">设置保存在当前浏览器，换设备后需要重新设置。</p></header>
    <section className="space-y-2" aria-labelledby="create-version-heading">
      <h2 id="create-version-heading" className="text-base font-semibold">新建表格体验</h2>
      <SettingToggle label="使用新版表格创建报价和生产单" description="开启后，新建报价及工费审核里的设计开发/报价员生产单使用可编辑粘贴表格；关闭时沿用原有图片/Excel 导入方式。生产数据工作台的业务新建生产单始终使用新版表格。工费审核入口按角色自动选单据类型：有设计开发角色优先设计开发，否则使用报价员。" checked={settings.useGridCreateForms} onChange={setUseGridCreateForms} />
    </section>
    <section className="space-y-2" aria-labelledby="record-settings-heading">
      <h2 id="record-settings-heading" className="text-base font-semibold">记录打开与选择</h2>
      <SettingToggle label="新标签页打开记录" description="列表点行、记录 ID 和工费关联报价按此打开。关闭后在当前页打开。" checked={settings.openRecordsInNewTab} onChange={setOpenRecordsInNewTab} />
      <SettingToggle label="弹窗内打开旧系统记录" description="开启后，点击报价或工费列表中的旧系统 ID 会在当前页面的大弹窗中查看。关闭后在新标签页打开。" checked={settings.openLegacyRecordsInDialog} onChange={setOpenLegacyRecordsInDialog} />
      <SettingToggle label="仅勾选列切换选中" description="三个列表只有勾选列（含空白处）切换选中，点行仍打开详情。关闭后，单击行勾选或取消勾选；双击或键盘 Enter 打开详情。" checked={settings.selectOnlyFromCheckboxColumn} onChange={setSelectOnlyFromCheckboxColumn} />
    </section>
    <section className="space-y-2" aria-labelledby="list-settings-heading">
      <h2 id="list-settings-heading" className="text-base font-semibold">列表显示</h2>
      <fieldset className="rounded-md border border-border bg-surface px-4 py-3"><legend className="px-1 text-sm font-medium">列表密度</legend><div className="mt-2 flex flex-wrap gap-2">{WORKSPACE_LIST_DENSITIES.map((item) => <label key={item.id} className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm ${settings.listDensity === item.id ? 'border-brand bg-brand-surface text-brand' : 'border-border'}`}><input type="radio" name="workspace-list-density" aria-label={item.label} value={item.id} checked={settings.listDensity === item.id} onChange={() => setListDensity(item.id)} className="size-4 accent-brand" />{item.label}<span className="text-xs text-muted">{item.rowHeight}px</span></label>)}</div><p className="mt-2 text-xs leading-5 text-muted">仅影响报价、生产、工费和合同列表行高，默认使用标准密度；不改变字段、分页或权限。</p></fieldset>
      <SettingToggle label="列表页面竖向滚动" description="开启后列表由页面上下滚动；关闭后表格占满剩余视口并在表格内竖向滚动。" checked={settings.listPageVerticalScroll} onChange={setListPageVerticalScroll} />
      {settings.listPageVerticalScroll && <fieldset className="rounded-md border border-border bg-surface px-4 py-3"><legend className="px-1 text-sm font-medium">横向滚动条位置</legend><div className="mt-2 flex gap-5"><ScrollbarPositionOption value="top" label="顶部" checked={settings.listHorizontalScrollbarPosition === 'top'} onChange={setListHorizontalScrollbarPosition} /><ScrollbarPositionOption value="bottom" label="底部" checked={settings.listHorizontalScrollbarPosition === 'bottom'} onChange={setListHorizontalScrollbarPosition} /></div></fieldset>}
    </section>
    <section className="space-y-2" aria-labelledby="detail-settings-heading">
      <h2 id="detail-settings-heading" className="text-base font-semibold">详情编辑</h2>
      <SettingToggle label="详情自动保存" description="开启后，珠宝报价和工费详情每次修改会在短暂停顿后自动写入。关闭后仍需点保存或按 Ctrl+S。从其他报价同步仍要再点保存。" checked={settings.autoSaveDetailEdits} onChange={setAutoSaveDetailEdits} />
    </section>
  </div>
}

function SettingToggle({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-surface px-4 py-3 hover:border-brand/40">
    <input type="checkbox" aria-label={label} checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 size-4 accent-brand" />
    <span className="min-w-0"><span className="block text-sm font-medium">{label}</span><span className="mt-1 block text-xs leading-5 text-muted">{description}</span></span>
  </label>
}

function ScrollbarPositionOption({ value, label, checked, onChange }: { value: ListHorizontalScrollbarPosition; label: string; checked: boolean; onChange: (value: ListHorizontalScrollbarPosition) => void }) {
  return <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="radio" name="list-horizontal-scrollbar-position" aria-label={label} value={value} checked={checked} onChange={() => onChange(value)} className="size-4 accent-brand" />{label}</label>
}
