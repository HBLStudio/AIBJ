export const PRODUCTION_ONBOARDING_VERSION = '2026-11-03.v1'

export type ProductionOnboardingModuleId = 'quickstart' | 'browse' | 'table' | 'collaboration'

export type ProductionOnboardingStep = {
  id: string
  title: string
  description: string
  action: string
  target: string
}

export type ProductionOnboardingModule = {
  id: ProductionOnboardingModuleId
  label: string
  description: string
  steps: readonly ProductionOnboardingStep[]
}

export type ProductionOnboardingRecord = {
  version: string
  started?: boolean
  dismissed?: boolean
  completed?: boolean
}

const quickstart: ProductionOnboardingModule = {
  id: 'quickstart',
  label: '快速上手',
  description: '用 1 分钟认识生产工作台的主要操作位置。',
  steps: [
    { id: 'status', title: '先选工作范围', description: '顶部状态、流程状态和个人视图用于切换要处理的生产单范围。', action: '点击对应状态或视图即可切换列表。', target: '[data-production-onboarding="status"]' },
    { id: 'search', title: '快速搜索', description: '搜索 SKU、记录编号、业务生产要求或跟单生产要求，多个关键词用空格分隔。', action: '输入关键词后回车或离开输入框。', target: '[data-production-onboarding="search"]' },
    { id: 'fields', title: '配置字段', description: '字段配置可以隐藏字段、调整顺序、冻结列，并直接定位到某一列。', action: '打开“字段配置”查看列设置。', target: '[data-production-onboarding="fields"]' },
    { id: 'filter', title: '筛选和排序', description: '可以组合多条筛选条件，并设置排序优先级。', action: '点击工具栏左侧的「筛选」或「排序」，也可在字段表头上右键。', target: '[data-workspace-filter-sort-control]' },
    { id: 'select', title: '选择记录', description: '可勾选单行、多选记录，表头复选框用于选择当前页。', action: '点击表头复选框选择或取消当前页。', target: '[data-workspace-select-all="production"]' },
    { id: 'edit', title: '编辑和批量处理', description: '允许编辑的单元格支持双击、Enter 或 F2；选区可复制、粘贴、清空和向下填充。', action: '先选中单元格，再按快捷键或直接编辑。', target: 'td[data-production-field]' },
    { id: 'batch', title: '按类别办理勾选的生产单', description: '按提交、导出、退回等类别办理已勾选的生产单，包含其他页的勾选。', action: '勾选生产单后打开对应类别。使用右键菜单时，可右键已勾选的单据，再展开对应分类的子菜单。', target: '[data-workspace-operation-category="submit"], [data-workspace-list-menu]' },
    { id: 'workflow', title: '办理和追溯本单', description: '操作列左侧显示本单当前可以办理的环节，例如「指派跟单」或「确认CAD图」。右侧可打开单据关系与历史。', action: '点击本行对应按钮。右键菜单模式可右键单据行或点击行号。', target: '[data-production-actions], [data-workspace-row-menu]',
    },
  ],
}

const browse: ProductionOnboardingModule = {
  id: 'browse',
  label: '浏览与定位',
  description: '学习如何快速找到需要处理的生产单。',
  steps: quickstart.steps.slice(0, 4),
}

const table: ProductionOnboardingModule = {
  id: 'table',
  label: '表格处理',
  description: '学习选择、编辑、复制粘贴、撤销和保存。',
  steps: [
    quickstart.steps[4],
    quickstart.steps[5],
    { id: 'history', title: '撤销和重做', description: '编辑后，表格上方现有操作栏内提供撤销和重做，处理未保存的单元格编辑和批量操作，包含图片粘贴。', action: '点击撤销或重做图标，或使用 Ctrl/Cmd+Z 撤销，Ctrl/Cmd+Shift+Z 或 Ctrl/Cmd+Y 重做。', target: '[data-production-onboarding="history"], .production-workspace-table' },
    { id: 'save', title: '保存修改', description: '草稿不会自动写入业务记录。点击操作栏的修改数量查看对比，更多编辑操作中可放弃修改。', action: '确认修改内容后点击操作栏的“保存修改”。', target: '[data-production-onboarding="save"], .production-workspace-table' },
  ],
}

const collaboration: ProductionOnboardingModule = {
  id: 'collaboration',
  label: '协作办理',
  description: '学习评论、导出和生产流程办理入口。',
  steps: [
    { id: 'comment', title: '评论区', description: '选中生产单后可以在右侧评论区查看上下文、补充说明和追踪协作信息。', action: '点击生产单行，或打开右上角评论区。', target: '[aria-label="展开评论区"], [aria-label="生产单评论区"]' },
    { id: 'export', title: '自定义导出', description: '可选择导出字段、列顺序和单据范围，字段配置按当前账号保存。', action: '打开「导出」并选择「自定义导出」。使用右键菜单时，可右键单据行后展开「导出」，也可从顶部「菜单」进入。', target: '[data-workspace-operation-category="export"], [data-workspace-list-menu]' },
    { id: 'workflow', title: '提交、退回和撤回', description: '点击本行的文字按钮可办理该单当前环节。勾选生产单后，可从对应分类提交、退回、撤回或作废。', action: '按办理弹窗提示核对单据，并填写该环节要求的原因或资料。', target: '[data-workspace-operation-category="submit"], [data-workspace-list-menu]' },
    { id: 'history', title: '查看历史记录', description: '历史记录展示已保存的修改和审批操作，便于核对谁在什么时候处理过本单。', action: '打开「单据关系与历史」。右键菜单模式可直接选择「历史记录」或「单据关系」。', target: '[data-production-actions] button[aria-label^="单据关系与历史 "], [data-workspace-row-menu]' },
  ],
}

export const productionOnboardingModules: readonly ProductionOnboardingModule[] = [quickstart, browse, table, collaboration]

export const productionShortcutTips = [
  ['选择与编辑', '单击选中；双击、Enter 或 F2 编辑；Esc 取消本次编辑。'],
  ['复制与粘贴', '选中单元格后 Ctrl/Cmd+C 复制，Ctrl/Cmd+V 按行列粘贴；进入文字编辑后只作用于当前格。'],
  ['选区与填充', '拖选或按住 Shift 扩大选区；Ctrl/Cmd+D 从选区顶行向下填充，不跨页。'],
  ['清空内容', 'Delete/Backspace 清空允许清空的内容，不删除生产记录。'],
  ['撤销与重做', 'Ctrl/Cmd+Z 撤销，Ctrl/Cmd+Shift+Z 或 Ctrl/Cmd+Y 重做；保存后历史会清空。'],
  ['保存修改', '修改先进入草稿，点击悬浮工具条的“保存修改”后才提交，并继续执行必填和权限校验。'],
] as const

export function productionOnboardingStorageKey(unionId: string | null | undefined) {
  return `aibj:production-onboarding:${PRODUCTION_ONBOARDING_VERSION}:${encodeURIComponent(unionId || 'anonymous')}`
}

export function readProductionOnboardingRecord(unionId: string | null | undefined): ProductionOnboardingRecord | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(productionOnboardingStorageKey(unionId))
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<ProductionOnboardingRecord>
    if (value.version !== PRODUCTION_ONBOARDING_VERSION) return null
    return {
      version: PRODUCTION_ONBOARDING_VERSION,
      started: value.started === true,
      dismissed: value.dismissed === true,
      completed: value.completed === true,
    }
  } catch {
    return null
  }
}

export function writeProductionOnboardingRecord(unionId: string | null | undefined, record: ProductionOnboardingRecord) {
  if (typeof window === 'undefined') return
  try { window.localStorage.setItem(productionOnboardingStorageKey(unionId), JSON.stringify({ ...record, version: PRODUCTION_ONBOARDING_VERSION })) } catch { /* The tour remains usable without persistence. */ }
}

