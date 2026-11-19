# 表格多选不允许选择全部数据 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让五个工作台的表头多选只作用于当前页，不再选择当前筛选结果的全部数据。

**Architecture:** 修改共用的 `workspaceListSelection` 与 `WorkspaceSelectAllCheckbox`，将表头动作收敛为当前页选择/取消当前页；各工作台移除全量 ID 请求参数。保留逐行选择和跨页选择集合，后端 `idsOnly` 接口不在本次删除。

**Tech Stack:** React、TypeScript、Node.js `node:test`、Playwright。

**Spec:** `docs/superpowers/specs/2026-11-19-workspace-selection-no-global-select-design.md`

## Global Constraints

- 表头多选只允许当前页，不允许选择当前筛选结果的全部数据。
- 逐行选择和跨页保留继续有效。
- 后端列表接口及其他业务范围核验仍可使用 `idsOnly`。
- 用户可见文案使用中文业务名称。
- 更新 `docs/会话与决策记录.md`，未发布公网。

## Review Focus

- 当前页全选后再次点击只取消当前页，不能清掉其他页已选记录。
- 同一页数据量等于筛选总数时，仍只展示当前页选择语义。
- 表头操作不能发起 `idsOnly` 请求或进入全量选择忙碌状态。
- 五个工作台调用同一逻辑，不能只修报价工作台。
- 刷新、翻页和批量操作继续使用已有逐行选择集合。

---

### Task 1: 收敛共用选择逻辑

**Files:**
- Modify: `web/src/workspaceListSelection.ts`
- Test: `web/src/workspaceListSelection.test.ts`

- [ ] **Step 1: 写失败测试**

  将“选择当前页后选择全部筛选结果”的断言改成“再次点击只取消当前页”，并增加当前页等于总数时仍使用“当前页”文案的断言。

- [ ] **Step 2: 运行定向测试确认失败**

  Run: `node scripts/run-tests.mjs web/src/workspaceListSelection.test.ts`

  Expected: FAIL，因为当前逻辑仍返回 `select-all`、`all` 状态和“选择全部”文案。

- [ ] **Step 3: 实现当前页选择动作**

  移除 `all` 状态和 `select-all` 动作；增加保留其他页 ID 的当前页取消函数，表头状态和文案只表达当前页或部分选择。

- [ ] **Step 4: 运行定向测试确认通过**

  Run: `node scripts/run-tests.mjs web/src/workspaceListSelection.test.ts`

  Expected: PASS。

### Task 2: 移除全量选择请求路径

**Files:**
- Modify: `web/src/WorkspaceSelectAllCheckbox.tsx`
- Modify: `web/src/QuotationWorkspace.tsx`
- Modify: `web/src/QuoteWorkspaceTable.tsx`
- Modify: `web/src/LaborWorkspace.tsx`
- Modify: `web/src/ContractWorkspace.tsx`
- Modify: `web/src/ProductionWorkspace.tsx`
- Test: `web/src/workspaceHeaderSelectionError.test.tsx`
- Delete: `web/src/loadWorkspaceSelection.ts`

- [ ] **Step 1: 写失败测试**

  将异步全量选择错误测试改为断言表头选择不调用 `fetch`，且二次点击只取消当前页并保留其他页 ID。

- [ ] **Step 2: 运行定向测试确认失败**

  Run: `node scripts/run-tests.mjs web/src/workspaceHeaderSelectionError.test.tsx`

  Expected: FAIL，因为当前 hook 会调用 `loadWorkspaceSelection`。

- [ ] **Step 3: 实现**

  删除 hook 的全量请求、进度和请求失败回调；五个工作台只传入当前页 ID、选中集合和状态错误回调，移除不再使用的 `idsUrl` 构造。

- [ ] **Step 4: 运行定向测试确认通过**

  Run: `node scripts/run-tests.mjs web/src/workspaceHeaderSelectionError.test.tsx`

  Expected: PASS。

### Task 3: 更新端到端选择断言

**Files:**
- Modify: `e2e/production-inventory-export.spec.ts`
- Modify: 受影响的工作台选择测试文件（按测试搜索结果确认）

- [ ] **Step 1: 更新断言**

  删除“第二次表头点击进入 `all` 状态”的断言，改为验证表头仍为当前页状态或取消当前页，并确认没有全量选择请求。

- [ ] **Step 2: 运行前端类型检查和相关测试**

  Run: `npm.cmd run typecheck --workspace web`

  Expected: PASS。

  Run: `node scripts/run-tests.mjs web/src`

  Expected: PASS。

### Task 4: 更新协作记录并完成验证

**Files:**
- Modify: `docs/会话与决策记录.md`

- [ ] **Step 1: 运行差异和构建检查**

  Run: `npm.cmd run build`

  Expected: PASS。

  Run: `git diff --check`

  Expected: PASS。

- [ ] **Step 2: 记录结论**

  记录本地实现、测试结果和未发布公网状态；不把本地结果写成公网已生效。
