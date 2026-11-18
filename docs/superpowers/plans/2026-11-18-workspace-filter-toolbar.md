# 五个业务工作台集中筛选排序交互实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将珠宝报价、生产数据、工费审核、合同下单和数据管理列表的列筛选、排序入口集中到工具栏面板，并移除业务列表表头中的筛选和排序图标。

**Architecture:** 新增一个复用的工具栏条件控制器，负责面板打开、草稿条件、多条件增删、排序和焦点恢复；现有各字段类型编辑器继续负责候选值、日期、数值、空值和状态文案。各工作台只提供字段清单、字段元数据和业务值转换，应用时继续写入现有列表状态和请求参数。

**Tech Stack:** React 19、TypeScript、Vite、Tailwind CSS、Playwright、现有 `QuoteListColumnFilterMenu` 和工作台列表状态模型。

**Spec:** `docs/superpowers/specs/2026-11-18-workspace-filter-toolbar-design.md`

## Global Constraints

- “筛选和排序”入口固定在列表工具栏左侧，搜索框继续位于中间，设置及其他工具继续位于右侧。
- 表头移除筛选按钮、排序入口及其可点击打开筛选面板的交互。
- 现有筛选字段、候选值、空值/非空值、日期、数值、材质款式、流程状态和下单状态规则保持。
- 流程状态与下单状态继续独立筛选和排序；接口提交值继续使用原值。
- 现有权限范围、计数、分页、全选、实时更新、个人视图和搜索行为保持。
- 数据管理保留分组和同步状态入口；只迁移列筛选与排序到集中面板。
- 以业务名称呈现字段和状态；不把数据库表名、接口键或代码属性写入用户可见文案。
- 桌面和 900 像素窗口下，面板超出高度时内部滚动，不推动表格顶部位置。

## Review Focus

- 多条筛选条件同时存在时，添加、修改、删除和应用只提交当前草稿，取消不会污染已应用条件；测试归入 Task 1。
- 流程状态和下单状态同时出现时，条件字段和接口值保持独立；测试归入 Task 2。
- 珠宝报价流程进度、生产状态等特殊字段使用现有专用文案和候选映射；测试归入 Task 2。
- 表头没有筛选入口后，字段配置、列定位、列宽、冻结列和整列复制仍可用；测试归入 Task 3。
- 900 像素窗口、长条件和大量条件不改变工具栏及表格顶部位置；测试归入 Task 4。

---

### Task 1: 建立集中筛选排序控制器

**Files:**
- Create: `web/src/WorkspaceFilterSortControl.tsx`
- Create: `web/src/workspaceFilterSort.ts`
- Modify: `web/src/WorkspaceListConditions.tsx`
- Modify: `web/src/QuoteListColumnFilter.tsx`
- Modify: `web/src/WorkspaceStatusFilterMenu.tsx`
- Modify: `web/src/QuoteProgressFilterMenu.tsx`
- Modify: `web/src/workspaceListControls.test.ts`
- Create: `web/src/workspaceFilterSort.test.ts`

**Interfaces:**
- Consumes: `WorkspaceColumnFilter`, `WorkspaceColumnFilterMeta`, `WorkspaceSort`, `QuoteListColumnFilterMenu` 的现有字段编辑能力。
- Produces:
  - `WorkspaceFilterSortControl`：接受当前筛选、排序、字段选项、字段元数据、字段编辑器和提交回调；输出工具栏入口、已应用摘要和集中面板。
  - `WorkspaceFilterFieldOption`：包含 `field`、业务显示名称和可选字段类型信息。
  - 统一的 `onApply(filters, sort)`、`onClearAll()`、`onRemoveFilter(field)` 和 `onClearSort()` 接口。

- [x] **Step 1: 为条件草稿行为写失败测试**

  为 `workspaceFilterSort.ts` 的纯函数写测试，覆盖以下可观察行为：

  - 空状态显示“暂无筛选或排序”及工具栏入口。
  - 面板可以展示多个已应用筛选条件和一个排序条件。
  - 添加第二条条件不会覆盖第一条条件。
  - 删除单条条件只移除对应字段。
  - 点击取消后，之前已应用的筛选和排序保持不变。
  - 点击清除全部后，提交空筛选和空排序。
  - 条件数量同时统计筛选和排序。

- [x] **Step 2: 运行新增测试确认失败**

  Run: `npm.cmd run test:web web/src/workspaceFilterSort.test.ts`

  Expected: FAIL，因为集中控制器尚未创建。

- [x] **Step 3: 实现 `WorkspaceFilterSortControl`**

  使用本地草稿保存筛选和排序，打开面板时从已应用状态初始化；筛选行按“字段 + 现有字段编辑器”呈现，支持新增、删除和清空；只在“应用”时调用工作台回调。面板内容使用最大高度和内部滚动，外部点击及 Escape 关闭，取消丢弃草稿。

- [x] **Step 4: 让现有字段编辑器支持集中面板嵌入**

  为 `QuoteListColumnFilterMenu` 增加隐藏独立排序区和保持父面板打开的嵌入能力；状态筛选和报价流程进度筛选提供嵌入渲染路径；数据管理沿用其参考资料字段类型转换。原有独立列筛选调用保持兼容，供参考资料选择弹窗等未迁移入口继续使用。

- [x] **Step 5: 扩展条件摘要以配合集中入口**

  保留条件摘要、单条清除、排序清除和“更多 +数量”行为；摘要入口与集中面板使用同一焦点和关闭规则，长文字使用换行和内部滚动。

- [x] **Step 6: 运行测试确认通过**

  Run: `npm.cmd run test:web web/src/workspaceFilterSort.test.ts web/src/workspaceListControls.test.ts`

  Expected: PASS。

### Task 2: 接入五个列表工作台并移除表头入口

**Files:**
- Modify: `web/src/WorkspaceListControls.tsx`
- Modify: `web/src/WorkspaceRecordTableHead.tsx`
- Modify: `web/src/QuoteWorkspaceTable.tsx`
- Modify: `web/src/QuotationWorkspace.tsx`
- Modify: `web/src/ProductionWorkspace.tsx`
- Modify: `web/src/LaborWorkspace.tsx`
- Modify: `web/src/ContractWorkspace.tsx`
- Modify: `web/src/DataWorkspace.tsx`
- Modify: `web/src/DataWorkspaceTableHead.tsx`
- Modify: `web/src/DataWorkspaceTableFilter.tsx`
- Modify: `web/src/ProductionColumnFilterMenu.tsx`
- Modify: `web/src/ContractReadOnlyTable.tsx`

**Interfaces:**
- Consumes: Task 1 的 `WorkspaceFilterSortControl` 和字段编辑器嵌入接口。
- Produces: 五个列表均从工具栏集中打开筛选排序面板；表头只保留业务字段标题、字段帮助、列选择、列宽和冻结相关交互。

- [x] **Step 1: 从共用工作台表头移除筛选入口**

  删除 `WorkspaceColumnHeader`、`WorkspaceRecordTableHead`、报价表头和数据管理表头中的筛选按钮、筛选状态样式和打开回调；保留字段图标、字段名称、字段帮助、列选择、列宽调整和固定列。

- [x] **Step 2: 清理各业务工作台的表头菜单状态**

  删除珠宝报价、生产数据、工费审核、合同下单及数据管理中仅服务于表头筛选的 `openMenu`/`openColumnFilter`、文档级外部点击监听、滚动关闭逻辑、Portal 菜单和相关定位函数。保留非列表工作台仍使用的筛选组件。

- [x] **Step 3: 接入珠宝报价集中面板**

  使用报价列定义和 `columnFilterFieldMap` 生成字段选项；将状态、流程进度、材质款式、日期、数值、人员和普通文本字段接入同一个面板；应用时更新 `columnFilters`、`sortField` 和 `sortDirection`，保持报价现有搜索、分页、个人视图和实时更新。

- [x] **Step 4: 接入生产数据集中面板**

  使用生产字段、生产状态和下单状态的实际显示转换；集中面板继续支持两种状态字段独立条件，现有生产列选择、字段帮助、冻结、列宽、单元格编辑、跨页选择和批量操作保持。

- [x] **Step 5: 接入工费审核和合同下单集中面板**

  分别使用工费和合同字段元数据；工费状态和合同状态继续使用专用业务名称；应用后沿用各自的页码重置、选择清理、游标和实时刷新逻辑。

- [x] **Step 6: 接入数据管理集中面板**

  将数据管理的列筛选和排序接入集中面板；保留分组条件、同步状态、视图切换、字段配置和级联条件入口。分组条件不伪装成列筛选条件，清除分组仍使用原行为。

- [x] **Step 7: 运行 Web 类型检查**

  Run: `npm.cmd run typecheck --workspace web`

  Expected: PASS。

### Task 3: 更新业务引导和现有交互测试

**Files:**
- Modify: `web/src/productionOnboardingModel.ts`
- Modify: `e2e/workspace-toolbar-conditions.spec.ts`
- Modify: `e2e/workspace-single-filter.spec.ts`
- Modify: `e2e/data-toolbar-conditions.spec.ts`
- Modify: `e2e/workspaces.spec.ts`
- Modify: `e2e/quote-list.spec.ts`
- Modify: `e2e/labor-list.spec.ts`
- Modify: `e2e/contract-entry-time.spec.ts`
- Modify: `e2e/contract-void.spec.ts`
- Modify: `e2e/production-column-help.spec.ts`
- Modify: `e2e/production-column-widths.spec.ts`
- Modify: `e2e/production-frozen-visibility.spec.ts`
- Modify: `e2e/production-cell-acceptance.spec.ts`
- Create: `e2e/workspace-filter-sort-toolbar.spec.ts`

**Interfaces:**
- Consumes: Task 2 的工具栏入口和字段选择器。
- Produces: 测试通过工具栏选择字段和设置条件，不再依赖表头筛选按钮。

- [x] **Step 1: 更新生产引导**

  将“表头的筛选图标可以组合条件”改为“工具栏的筛选和排序入口可以组合条件”，目标定位改为工具栏入口。

- [x] **Step 2: 增加集中面板浏览器回归**

  覆盖桌面和 900 像素窗口：

  - 表头筛选按钮数量为 0；
  - 工具栏入口可打开；
  - 添加两个字段条件并应用；
  - 修改和删除单条条件；
  - 设置排序升序/降序并清除；
  - 流程状态与下单状态分别设置；
  - Escape、点击外部、取消、清除全部；
  - 长条件和面板内部滚动；
  - 表格顶部位置与工具栏高度保持。

- [x] **Step 3: 更新现有工作台测试入口**

  将原来通过表头按钮打开列筛选的测试改为先打开工具栏面板、选择对应字段，再验证原有请求、候选值、排序、状态和权限断言。删除“表头存在筛选按钮”的旧成功断言。

- [x] **Step 4: 运行定向浏览器测试**

  Run: `npx.cmd playwright test e2e/workspace-filter-sort-toolbar.spec.ts e2e/workspace-toolbar-conditions.spec.ts e2e/data-toolbar-conditions.spec.ts --project=desktop --project=narrow-desktop`

  Expected: PASS。

### Task 4: 完成验证、文档和交付记录

**Files:**
- Modify: `docs/开发文档.md`
- Modify: `docs/会话与决策记录.md`
- Modify: `docs/superpowers/specs/2026-11-18-workspace-filter-toolbar-design.md`

- [x] **Step 1: 更新开发文档**

  记录集中筛选排序入口、表头图标移除、五个列表的范围、状态字段独立性、数据管理分组保留和桌面/900 像素验收口径。

- [x] **Step 2: 更新会话与决策记录**

  记录日期、状态、实现结论、验证结果和未执行事项；明确本地实现与公网发布分别汇报，不把本地验收写成公网生效。

- [x] **Step 3: 运行前端单元、类型、构建和差异检查**

  Run:

  - `npm.cmd run test:web`
  - `npm.cmd run typecheck --workspace web`
  - `npm.cmd run build --workspace web`
  - `git diff --check`

  Expected: all commands PASS；仓库既有且与本次无关的问题单独记录。

- [x] **Step 4: 运行业务正文术语检查**

  Run: `python C:\Users\28400\.codex\tools\check_business_artifact.py docs/开发文档.md docs/会话与决策记录.md`

  Expected: PASS，新增用户可见说明不出现未获准的内部标识符。

- [x] **Step 5: 汇总交付**

  检查工作区差异只包含本任务相关文件，说明修改文件、验证结果、未执行的公网发布和任何剩余边界。
