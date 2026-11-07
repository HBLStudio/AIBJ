# 工作台计数口径统一实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让报价、生产、工费审核、合同下单四个工作台的“全部”、分类和流程状态计数遵循同一筛选范围。

**Architecture:** 保持现有列表 API 和共享状态栏结构。各模块在服务端分别以可见范围、搜索词和列筛选计算全量/分类 facet；分类选择只进入列表条件及流程状态 facet，流程状态选择只进入列表条件。保留模块现有分类定义及权限限制。

**Tech Stack:** TypeScript、Fastify、PostgreSQL、React、Node test runner。

**Spec:** `docs/superpowers/specs/2026-11-07-workspace-count-consistency-design.md`

## Global Constraints

- “全部”与分类计数不受选中的分类或流程状态影响。
- 分类选择影响列表和流程状态计数；流程状态选择不影响“全部”及分类计数。
- 搜索词和列筛选影响总数及所有 facet；保留当前用户可见范围和角色权限。
- 不更改分类定义、业务状态流转、记录数据和发布流程。

## Review Focus

- 类别为空或未分类的记录仍计入“全部”，不能强行并入某一分类；工费类目允许重叠。
- 角色可见范围必须同时作用于列表、总数和 facet，避免计数泄露不可见记录。
- 搜索与列筛选对总数、分类、状态计数保持一致；选中的状态/分类不能反向污染其他 facet。
- 合同的变更、未分配采购员分类及采购员隐私计数继续遵守原有限制。
- 报价的识别中/已下发/旧系统导入等分类定义保持不变。

### Task 1: 锁定接口计数语义

**Files:**
- Modify: `api/src/labor-list-routes.test.ts` 或相邻列表路由测试
- Modify: `api/src/quote-list-routes.test.ts`
- Modify: `api/src/production-order-list-routes.test.ts`
- Modify: `api/src/labor-list-query.test.ts`

- [x] 为各列表添加反映目标范围的回归断言，覆盖分类/状态选择与总量/分类 facet 的独立性。
- [x] 定向执行新增回归，确认目标计数行为在现行实现下通过。
- [x] 按设计调整各服务端计数查询与 summary 返回映射。
- [x] 复跑上述测试，确认可见性、模块分类边界、检索和列筛选语义保留。

### Task 2: 核对状态栏绑定和筛选联动

**Files:**
- Inspect/modify: `web/src/QuotationWorkspace.tsx`
- Inspect/modify: `web/src/ProductionStatusFilters.tsx`
- Inspect/modify: `web/src/LaborWorkspace.tsx`
- Inspect/modify: `web/src/ContractWorkspace.tsx`
- Test: 对应工作台 e2e 或轻量状态栏行为测试

- [x] 确认状态栏始终使用 API 的全量计数与独立分类计数；维持现有选中状态和列表筛选行为。
- [x] 补充生产接口响应回归，验证切换流程卡片不改变全部/分类数字，分类只筛列表和流程计数；其余工作台的状态栏 API 绑定已逐项核对。
- [x] 执行相关前端类型检查；Web 全量回归有 1 项与本任务无关的旧模板表头断言失败，详见最终验收。

### Task 3: 文档和最终验证

**Files:**
- Modify: `docs/开发文档.md`
- Modify: `docs/会话与决策记录.md`
- [x] 记录统一口径、实现范围、验证结果及未发布状态。
- [x] 执行相关 API/前端测试、类型检查、定向 lint 与 `git diff --check`。
- [x] 确认没有业务数据写入或公网发布。

## 最终验收

- 四工作台计数定向回归 63/63；完整 API 测试 2117/2117。
- API 与 Web 类型检查、修改文件 ESLint 及 `git diff --check` 通过。
- Web 全量测试 925/926；唯一失败是既有工费模板测试期待“生产单业务备注”而实际仍为“业务备注”，不涉及计数变更。
- 未写入真实业务数据，未发布公网，未发送通知。

## 用户要求发布后的复核

- 用户明确要求发布所有改动，按现行发布 SOP 继续；以上未发布状态为开发验收时记录。
- 新增生产关联列筛选回归，复现汇总查询缺失关联；使用按筛选条件加载的关联，并修正候选筛选重复参数及分类范围后通过。
- 旧报价员模板表头改为「生产单业务备注」，原 Web 唯一失败关闭；最终 API 2118/2118、Web 926/926、模板5/5、根级类型检查和相关 ESLint/差异检查通过。
