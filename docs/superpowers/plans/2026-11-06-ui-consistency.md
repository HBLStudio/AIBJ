# UI 与交互一致性修复实施计划

> **For agentic workers:** 使用 systematic-debugging、test-driven-development 与 verification-before-completion，按下列独立任务实施；并行任务各自拥有独立文件。

**Goal:** 修复审查 U01–U15，并落实不改变业务规则的 O01–O06 体验优化。

**Architecture:** 沿用现有 React、UiButton、状态组件和主题；复用弹窗焦点机制，修正异步状态及部分成功恢复。失败重试只作用于未完成部分，接口、权限、审批及计价规则保持现有语义。

**Tech Stack:** React / TypeScript / Tailwind / Node test / Playwright。

**Spec:** `docs/UI与交互一致性审查-20261106.md`。用户后续指令“修复并优化”已授权本计划；不再等待审查报告中的旧“待确认”状态。

**最终状态（2026-11-06）：** 任务 A–D 的实现已完成。独立复核问题已修复；最终弹窗 58/58、详情保存 8/8，lint 0 错误/1 警告。用户追加“立即发布当前所有改动，不用测试”，停止尚未完成的开发复验，转入既有发布 SOP；下列原计划的“不发布”约束被最新授权替代。各阶段证据及未复验范围见审查报告第 7 节，不能将未勾选验证项视作已通过。

## 全局约束

- 保留当前操作顺序、默认视图和草稿保留策略，不发布、不推送、不发送通知。
- 使用当前工作区，保留并行工费可靠性实现；仅局部修改共享文档和 LaborWorkspace。
- 所有浏览器写入在 E2E 模式、模拟 API 下执行，不访问真实数据库或飞书。
- 新行为按职责放入小文件；针对本任务拆分过大模块，不扩展无关职责。
- 文案与样式小改以浏览器核对验证；误提交、丢失输入、部分成功等行为先补失败回归。

## 重点复核

- 输入法组合输入、长按 Enter、取消按钮 Enter：均不能误提交。
- 嵌套图片、下拉或二次确认：只处理最上层 Escape，关闭后恢复可用触发点。
- 图片多列部分成功：保留记录及失败文件，不重复 POST 或重复上传已成功列。
- 刷新失败时已有记录仍可查看，不错误显示或播报成功空集合。
- 关闭/重开、记录切换和慢请求：旧状态不误显示为新对象的保存结果。

## 任务 A：弹窗键盘与链接边界（U01、U03 合同/链接、U12）

**文件：** `ProductionBulkQuantityDialog.tsx`、`ContractHistoryDialog.tsx`、`QuoteLinkField.tsx`、`useNewQuoteDialogFocus.ts`，以及专用 `e2e/ui-dialog-*.spec.ts`。

**接口：** 保留 `useNewQuoteDialogFocus(dialogRef, busy, onClose)`；允许添加可选参数且不得破坏既有调用。数据弹窗由任务 B 接入。

- [ ] 补真实组件/页面回归，确认取消 Enter 误提交、焦点未进入/逃逸和链接无反馈。
- [ ] 将 Enter 限定于输入框或正常按钮语义；统一焦点进入、环绕、恢复与最上层 Escape。
- [ ] 链接显示数量、重复/上限解释，禁止无效添加，删除后恢复。
- [ ] 定向回归通过；返回文件清单与验证证据。

## 任务 B：数据新增与删除恢复（U02、U03 数据、U10、U11、O04 数据）

**文件：** `DataWorkspaceCreateDialog.tsx`、`DataWorkspace.tsx`、`useDataWorkspaceCellSave.ts`，必要时新增创建/删除职责文件；专用 `e2e/ui-data-*.spec.ts`。不修改任务 A 焦点 hook。

**接口：** 创建结果显式区分完整成功和附件部分成功，携带已创建记录与失败列/文件；重试继续原记录。图片预览沿用 ImageViewer 现有层级参数。

- [ ] 补 API 模拟回归：图片失败保留输入，重试无第二次建单；删除失败可再次 DELETE 原对象。
- [ ] 保留创建记录和失败附件，锁定已提交文本；成功列不再上传，失败列原地重试。
- [ ] 数据新增接入共享焦点逻辑；预览在表单上方，一次 Escape 仅关闭预览。
- [ ] 退出提示明确已保存/未上传部分；删除确认保留对象和局部错误。
- [ ] 针对多列部分成功、重复点击、关闭恢复运行定向验证。

## 任务 C：控件语义与创建体验（U05–U09、U13–U15、O03、O04 表格）

**文件：** `OperationSettingsPage.tsx`、`ProductionListActionFields.tsx`、`QuoteOrderGridDialog.tsx`、`ProductionOrderGridDialog.tsx`、`LaborOrderGridDialog.tsx`、`styles.css`、`QuoteWorkflowActions.tsx`、`ProductionCopyDialog.tsx`、`QuoteSilverPriceField.tsx` 及所需小组件；专用 `e2e/ui-controls-*.spec.ts`。

**接口：** 保持所有业务 action 与保存处理器原样，重试银价历史只调用读取；详情错误继续既有 Toast 路径。

- [ ] 银价加载/失败回归先复现，新增复制加载/错误阶段验证。
- [ ] 修正设置适用范围、动作语义颜色、有效焦点 token、关闭命中框和 CSS layer。
- [ ] 取消/复制准备使用现有组件；报价长帮助折叠、退出提示明确行数/附件及当前保留规则。
- [ ] 浏览器核对正常、禁用、focus、加载、失败以及窄屏。

## 任务 D：列表状态与操作反馈（U04、O01、O02、O05、O06）

**文件：** `WorkspaceListControls.tsx`、`QuoteWorkspaceTable.tsx`、`LaborWorkspace.tsx`、`ContractWorkspace.tsx`、`ProductionWorkspace.tsx`、报价/工费保存入口和 `useQuoteWorkspaceActions.ts`；新建测试专用组件状态 fixture 与 `e2e/ui-workspace-*.spec.ts`。

**接口：** 分页新增可选读取状态；共享批量操作栏新增可选选中数量/提示。保存反馈直接消费已有 dirty/saving/error/sync 状态，不新增保存过程。

- [ ] 补首次失败与刷新失败回归，断言无成功空态/零数量播报且保留旧数据。
- [ ] 分页和列表按 loading/error/success 互斥呈现；已有选择时明确数量，无选择时给操作指引。
- [ ] 原保存入口附近提示未保存、保存中、已保存或失败，外部同步单独说明。
- [ ] 删除确认显示单条编号/SKU与批量数量/范围，保留软删除与权限语义。
- [ ] 添加仅测试使用的组件状态展示，覆盖按钮、输入、状态与弹窗，不增加生产导航。

## 集成验收与交付

- [ ] 复核三个并行补丁和主流程的交互边界；修正有证据的集成问题。
- [ ] 执行 Web 单测、受影响 E2E、Web 类型检查、lint、构建/包体门禁。
- [ ] 本地截图核对桌面、窄桌面和相关移动交互，不将模拟接口等同真实外部联调。
- [ ] 更新审查报告、开发文档及会话记录，明确已完成项、证据与未验证范围。
