# 工费审核批量修改供应商实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在工费审核列表的「批量修改」弹窗中增加有效供应商选择，并在每条批量事务中同步准确关联的报价、生产单、工费资料、合同和外部报价来源，同时保留现有金额修改、幂等和失败重试行为。

**Architecture:** 沿用现有工费批量修改链路。前端把供应商设定附加到一个批量金额操作中，避免同一记录重复改供应商；后端在逐记录事务中锁定当前资料、重新校验供应商花名册和权限，再调用与单条保存共用的供应商联动辅助。新增工费工作台专用候选接口，候选接口使用批量修改本身的权限，不复用生产数据工作台的角色门禁。

**Tech Stack:** React 19、TypeScript、Fastify、PostgreSQL、Node `node:test`、现有 `requestJson`、现有供应商花名册查询和外部报价待同步任务。

**Spec:** `docs/superpowers/specs/2026-11-18-labor-batch-supplier-design.md`

## Global Constraints

- 每条记录独立事务；任何权限、状态、供应商、关联或写入失败都回滚该条记录。
- 供应商必须来自未删除且采购员归属唯一、有效的供应商花名册记录；批量接口拒绝空供应商和手工输入的无效名称。
- 涨价工费沿单条保存规则不允许通过本入口修改供应商；同批其他记录仍逐条返回结果。
- 供应商与金额同时提交时，供应商最多进入一个请求编号；重试使用原请求体和原请求编号。
- 关联资料按当前准确本地关联处理；不按 SKU 猜测，不因没有工费流程生产单而跳过已有报价、工费资料或合同。
- 外部报价来源只写入现有待同步任务；不在请求事务中假设外部写入已经完成。
- 不改变现有批量金额的设置、增加、减少、精度、零值和负数保护。
- 不修改数据库表结构，不新增依赖，不发布公网。
- 当前工作区含其他任务的未提交改动；实施时只修改本计划列出的文件，不重置、覆盖、格式化或提交无关文件。
- 生产代码必须先有能正确失败的测试；每个测试周期都要先运行红灯，再实现，再运行绿灯。

## Review Focus

- 供应商名称相同但花名册采购员归属冲突时，候选和锁内保存都必须拒绝，不能取第一条。
- 关联生产单不存在或不是工费流程时，报价、工费资料和合同仍要按准确关联完成更新。
- 供应商附在首个金额操作后，第二个金额操作失败再重试时，不能重复更新供应商、采购员或外部待同步任务。
- 同一供应商再次提交时，供应商部分跳过重复写入，但同一请求中的金额仍必须正确保存并留下对应审计回执。
- 供应商花名册在弹窗加载后被删除、采购员被清空或记录状态在等待期间变化时，整条记录必须失败且无部分写入。

---

### Task 1: 抽取供应商校验与跨资料联动，并提供工费候选接口

**Files:**

- Modify: `api/src/purchaser-users.ts`
- Modify: `api/src/purchaser-users.test.ts`
- Modify: `api/src/production-labor-entry.ts`
- Modify: `api/src/production-labor-entry.test.ts`
- Create: `api/src/labor-batch-suppliers.ts`
- Create: `api/src/labor-batch-suppliers.test.ts`
- Modify: `api/src/app.ts`

**Interfaces:**

- Produces `listValidSupplierRoster(pool): Promise<SupplierRosterRow[]>` and `findValidSupplierRoster(pool, supplierName): Promise<SupplierRosterRow | null>`; both must collapse duplicate same-name rows only when purchaser union ID is the same, and exclude same-name rows with conflicting purchaser assignments.
- Keeps `syncProductionLaborSupplier(client, quoteId, fields)` as the shared single-save entry point, but changes its internal behavior so the absence of a工费流程生产单 does not prevent updating the accurate报价、工费资料和合同关联。
- Produces `registerLaborBatchSupplierRoutes(app, config, pool)` with `GET /api/labor-fee-confirmations/batch/suppliers`, returning `{ suppliers: Array<{ name: string }> }` after applying the same workspace access, batch-edit permission and policy check as the batch modification endpoint.

- [ ] **Step 1: Write failing supplier-resolution tests**

  Extend `api/src/purchaser-users.test.ts` with tests for one valid roster row, two same-name rows with the same purchaser, and two same-name rows with different purchasers. Assert that only the first two cases resolve to one usable supplier and the conflict resolves to `null` or is excluded.

  Extend `api/src/production-labor-entry.test.ts` with a case where the quote has no matching工费流程生产单 but the resolver still updates the quote, labor snapshot and contract; add a case proving an invalid or conflicting supplier performs no update.

- [ ] **Step 2: Run the focused tests and confirm the intended red failures**

  Run:

  ```powershell
  npm.cmd test --workspace api -- src/purchaser-users.test.ts src/production-labor-entry.test.ts
  ```

  Expected: the new duplicate-resolution and no-production-order assertions fail because the new resolver and shared-link behavior do not exist yet. Fix test setup errors until the failure is caused by the missing behavior.

- [ ] **Step 3: Implement the valid roster resolver and shared supplier synchronization**

  In `api/src/purchaser-users.ts`, add the two interfaces above without changing the existing production workspace candidate behavior unless the new helper requires it. Use the current non-deleted supplier roster query and current purchaser mapping; treat a conflicting same-name assignment as ambiguous.

  In `api/src/production-labor-entry.ts`, validate the requested supplier before any update, build the canonical supplier and purchaser fields once, update the production quote, all non-deleted labor confirmations and all non-deleted supplier contracts, and update the production order payload only when the related order is a工费流程生产单. Preserve the existing single-save empty-value compatibility at this layer; the batch caller will reject empty values before invoking it.

- [ ] **Step 4: Add the labor batch supplier route and register it**

  Implement `registerLaborBatchSupplierRoutes` so users without a valid session, labor workspace access, `labor.save` policy, or batch-final-results role are rejected with the existing authorization errors. The route returns only unique valid supplier names and never exposes an ambiguous name.

  Import and register it near `registerLaborBatchFinalResultsRoutes` in `api/src/app.ts`. Add route-level tests in `api/src/labor-batch-suppliers.test.ts` for authorized access, unauthorized access, empty roster, and ambiguous supplier filtering using the repository’s existing Fastify injection/test fixtures.

- [ ] **Step 5: Run Task 1 tests and typecheck**

  Run:

  ```powershell
  npm.cmd test --workspace api -- src/purchaser-users.test.ts src/production-labor-entry.test.ts src/labor-batch-suppliers.test.ts
  npm.cmd run typecheck --workspace api
  ```

  Expected: all focused tests pass and the API typecheck exits with code 0.

### Task 2: Extend the batch request, transaction and idempotency path for supplier changes

**Files:**

- Modify: `api/src/labor-batch-final-requests.ts`
- Modify: `api/src/labor-batch-final-results.ts`
- Modify: `api/src/labor-batch-final-results.test.ts`
- Modify: `api/src/labor-batch-final-requests.test.ts`
- Modify: `web/src/errorMessages.ts`
- Modify: `web/src/errorMessages.test.ts`

**Interfaces:**

- `parseLaborBatchFinalResultsBody(body)` returns the existing `amounts` and `operation`, plus an optional trimmed `supplier` string. A present empty supplier returns `labor_batch_supplier_required`.
- `ensureLaborBatchFinalRequest(client, request, amounts, operation, supplier?)` includes the supplier in the request hash.
- `applyLaborBatchFinalResult(pool, row, session, change, operation, roles, request?)` consumes `change: { amounts: BatchFinalAmounts; supplier?: string }`, preserving the existing amount resolver as a separate helper.

- [ ] **Step 1: Write failing parser, hash and transaction tests**

  In `api/src/labor-batch-final-results.test.ts`, add assertions that:

  - supplier-only bodies parse successfully;
  - supplier plus final price parses successfully;
  - present empty or non-string supplier is rejected;
  - a涨价工费 record rejects supplier modification without changing any table;
  - a valid supplier update writes the quote, production order when applicable, labor snapshot, contract and external outbox fields;
  - a missing production order does not suppress the quote, labor or contract updates;
  - a same supplier skips duplicate supplier/outbox writes while an amount in the same request still changes;
  - an invalid, ambiguous or purchaser-missing supplier rolls back all changes.

  In `api/src/labor-batch-final-requests.test.ts`, add assertions that changing only the supplier changes the request hash, replaying the same supplier body returns the original receipt, and reusing the request ID with a different supplier is rejected before the second write.

  In `web/src/errorMessages.test.ts`, add the Chinese messages for the new supplier-required, invalid, ambiguous, purchaser-missing and supplier-change-forbidden errors.

- [ ] **Step 2: Run the new backend tests to verify red**

  Run:

  ```powershell
  npm.cmd test --workspace api -- src/labor-batch-final-results.test.ts src/labor-batch-final-requests.test.ts
  npm.cmd run test:web -- web/src/errorMessages.test.ts
  ```

  Expected: the new supplier assertions fail because the request parser, request hash and transaction do not yet carry supplier data. Existing amount tests must continue to run; fix only test harness issues before implementation.

- [ ] **Step 3: Add supplier to request parsing and idempotency**

  Extend the request body type and parser in `api/src/labor-batch-final-results.ts`. A supplier property is optional, but when present it must be a non-empty string after trimming. Keep the existing “at least one amount” rule only when supplier is absent.

  Pass supplier into `ensureLaborBatchFinalRequest` and include it in the canonical hash. Preserve old unkeyed amount requests; all frontend supplier requests will use a request ID so supplier side effects have a stable replay key.

- [ ] **Step 4: Implement the supplier branch inside each record transaction**

  In `applyLaborBatchFinalResult`, lock and re-read the current labor row as today, then apply the existing permission/status/test-scope checks before validating the requested supplier. Reject supplier changes for涨价工费 and resolve the supplier again from the valid roster helper.

  Call the shared supplier synchronization within the same transaction. Use the returned canonical supplier/purchaser fields to create one external quote-source outbox entry for the supplier operation, with a key derived from the batch request ID when present and the supplier field fingerprint for legacy unkeyed calls. Do not create an outbox entry when the supplier is unchanged.

  Keep amount calculation and contract status transitions unchanged. Include supplier fields in the audit and local save record when supplier is supplied. Write the batch receipt only after every local update, audit and outbox insert succeeds.

- [ ] **Step 5: Map supplier failures without hiding unrelated failures**

  Extend the route error mapping so supplier-required, invalid, ambiguous, purchaser-missing and supplier-change-forbidden errors become per-record results. Keep unexpected database/outbox errors mapped to `labor_save_failed` and logged with the record ID.

- [ ] **Step 6: Run Task 2 tests and API typecheck**

  Run:

  ```powershell
  npm.cmd test --workspace api -- src/labor-batch-final-results.test.ts src/labor-batch-final-requests.test.ts
  npm.cmd run typecheck --workspace api
  ```

  Expected: all existing amount/idempotency tests and the new supplier tests pass.

### Task 3: Add supplier to the frontend value model and operation grouping

**Files:**

- Modify: `web/src/laborBatchFinalResults.ts`
- Modify: `web/src/laborBatchFinalResults.test.ts`
- Modify: `web/src/laborBatchFinalAttempt.ts`
- Modify: `web/src/laborBatchFinalAttempt.test.ts`
- Modify: `web/src/useLaborBatchFinalResults.tsx` only if the expanded body type requires an explicit call-site change

**Interfaces:**

- `LaborBatchFinalResultsValues` gains `supplier?: string` and a private interaction/validity state may be kept in the dialog rather than persisted.
- `LaborBatchFinalResultsBody` gains `supplier?: string`.
- `laborBatchFinalResultsBodies(values, recordIds)` attaches supplier to exactly one generated body: the sole body for supplier-only changes, or the first amount body when amount operations split.
- `restoreLaborBatchFinalAttempt` accepts an optional non-empty supplier string and rejects malformed persisted bodies.

- [ ] **Step 1: Write failing frontend grouping and recovery tests**

  In `web/src/laborBatchFinalResults.test.ts`, add assertions for supplier-only, supplier plus same-operation amounts, supplier plus split price/plate operations, blank supplier, and amount-only bodies. Assert that supplier appears in at most one body and is attached to the first operation.

  In `web/src/laborBatchFinalAttempt.test.ts`, assert that supplier remains unchanged after JSON serialization and that retrying a split operation resends the original supplier-bearing body with the original request ID.

- [ ] **Step 2: Run the frontend tests to verify red**

  Run:

  ```powershell
  npm.cmd run test:web -- web/src/laborBatchFinalResults.test.ts web/src/laborBatchFinalAttempt.test.ts
  ```

  Expected: the new supplier assertions fail because the value and body types do not yet contain supplier.

- [ ] **Step 3: Implement supplier-aware grouping and persistence validation**

  Trim and validate supplier input at body construction. Preserve the existing amount parsing and split behavior. Attach supplier to the first generated body only, preserving body order and request ID generation.

  Extend recovery validation so a restored supplier value must be a string with non-whitespace content when present; do not rewrite old attempts that contain only amounts.

- [ ] **Step 4: Run Task 3 tests and web typecheck**

  Run:

  ```powershell
  npm.cmd run test:web -- web/src/laborBatchFinalResults.test.ts web/src/laborBatchFinalAttempt.test.ts
  npm.cmd run typecheck --workspace web
  ```

  Expected: all focused model/recovery tests pass and the web typecheck exits with code 0.

### Task 4: Add the supplier picker and connect the dialog to the batch attempt

**Files:**

- Modify: `web/src/LaborBatchFinalResultsDialog.tsx`
- Modify: `web/src/errorMessages.ts`
- Modify: `web/src/errorMessages.test.ts` if UI fallback messages need coverage
- Modify: `web/src/LaborWorkspace.tsx` only if the dialog callback or loading state requires an explicit prop

**Interfaces:**

- The dialog loads `GET /api/labor-fee-confirmations/batch/suppliers` when opened and displays the existing `SupplierPicker`.
- A supplier value is included only after an actual candidate selection. Typing text without selecting a candidate leaves the supplier invalid and prevents confirmation when that field is being used.
- Amount-only changes remain supported. Supplier-only changes are accepted when a valid candidate is selected.
- Loading failure, empty candidate list, invalid typed supplier and backend supplier errors are shown in readable Chinese and can be retried where the existing dialog pattern supports retry.

- [ ] **Step 1: Add a failing model-level confirmation test for supplier-only changes**

  Extend `web/src/laborBatchFinalResults.test.ts` so `canConfirmLaborBatchFinalResults({ supplier: '供应商甲' })` is true, while `{ supplier: ' ' }` and an interaction state with no selected supplier are false. Keep the existing amount-only cases true.

- [ ] **Step 2: Run the model test and verify red**

  Run:

  ```powershell
  npm.cmd run test:web -- web/src/laborBatchFinalResults.test.ts
  ```

  Expected: the supplier-only and blank-supplier assertions fail because the dialog model currently knows only amounts.

- [ ] **Step 3: Implement the dialog supplier loading and selection state**

  Add supplier loading state, retry state, and a selected-candidate flag to `LaborBatchFinalResultsDialog`. Render the picker above the amount fields with the label「供应商」, keep the current amount instructions, and include the selected name in the submitted values.

  Preserve keyboard focus, Escape cancellation, loading feedback and existing `+/-` semantics. When a user types into the picker without selecting a candidate, prevent submission of a supplier change and show「请选择有效的供应商。」. Keep the confirm button enabled for untouched supplier plus valid amount changes so existing amount-only editing remains usable.

- [ ] **Step 4: Add error text and wire the existing submit callback**

  Add mappings for supplier candidate loading, required supplier, invalid supplier, ambiguous supplier, purchaser missing and supplier change forbidden. Keep the existing `onConfirm(values)` callback so `useLaborBatchFinalResults` and its recovery storage use the same operation path.

- [ ] **Step 5: Run frontend focused tests and typecheck**

  Run:

  ```powershell
  npm.cmd run test:web -- web/src/laborBatchFinalResults.test.ts web/src/laborBatchFinalAttempt.test.ts web/src/errorMessages.test.ts
  npm.cmd run typecheck --workspace web
  ```

  Expected: all focused tests pass and the web typecheck exits with code 0.

### Task 5: Update project records and perform full verification

**Files:**

- Modify: `docs/开发文档.md`
- Modify: `docs/会话与决策记录.md`
- Verify only: files changed by Tasks 1–4

- [ ] **Step 1: Add a failing or pending verification checklist before documentation edits**

  Re-read the design and this plan. Make a checklist covering candidate authorization, supplier-only, supplier plus amount, split-operation retry, all five association targets, no-production-order behavior, invalid/ambiguous supplier, missing purchaser,涨价工费 rejection, same-supplier no-op, rollback and external outbox idempotency.

- [ ] **Step 2: Run focused backend, frontend and shared tests**

  Run:

  ```powershell
  npm.cmd test --workspace api -- src/purchaser-users.test.ts src/production-labor-entry.test.ts src/labor-batch-suppliers.test.ts src/labor-batch-final-results.test.ts src/labor-batch-final-requests.test.ts
  npm.cmd run test:web -- web/src/laborBatchFinalResults.test.ts web/src/laborBatchFinalAttempt.test.ts web/src/errorMessages.test.ts
  npm.cmd run test:shared
  ```

  Record actual pass/fail counts in `docs/会话与决策记录.md`. Do not describe skipped or unexecuted browser/publication checks as passed.

- [ ] **Step 3: Run repository quality checks**

  Run:

  ```powershell
  npm.cmd run lint
  npm.cmd run typecheck
  npm.cmd run build
  git diff --check
  ```

  Inspect failures caused by the current shared dirty worktree separately from failures caused by this feature. Do not reset or edit unrelated files to make a check green.

- [ ] **Step 4: Update the development and session documents**

  Record the final business behavior using Chinese业务名称, the candidate permission rule, the no-production-order boundary, the supplier/amount grouping rule, the tests actually run, and the fact that公网发布验收 was not performed because the user did not request publication.

- [ ] **Step 5: Perform a final diff and source-scope review**

  Run:

  ```powershell
  git status --short
  git diff --stat -- api/src/purchaser-users.ts api/src/production-labor-entry.ts api/src/labor-batch-suppliers.ts api/src/labor-batch-final-requests.ts api/src/labor-batch-final-results.ts web/src/laborBatchFinalResults.ts web/src/laborBatchFinalAttempt.ts web/src/LaborBatchFinalResultsDialog.tsx web/src/errorMessages.ts docs/开发文档.md docs/会话与决策记录.md
  ```

  Confirm the diff contains only this feature’s edits among the listed paths, no schema migration, no credential output, and no public deployment.

## Plan Self-Review

- **Spec coverage:** Tasks 1–2 cover candidate authorization, valid/ambiguous supplier validation, all local association writes, no-production-order behavior, outbox creation and rollback. Tasks 3–4 cover supplier-only submission, supplier plus amount, split operation grouping, retry persistence and dialog interaction. Task 5 covers documentation and required verification.
- **Step scan:** Each task begins with tests, runs the expected red failure, implements one bounded unit, and runs a focused green check before the next unit.
- **Type consistency:** The batch parser exposes `supplier` alongside `amounts`; request hashing receives the same supplier; frontend bodies use the same optional `supplier` property; recovery accepts the same body shape.
- **Review focus coverage:** The five review-focus cases are explicitly tested in Tasks 1–3 and rechecked in Task 5.
- **Proportion:** The plan records file boundaries, public helper signatures, test names/behaviors and command checks without prescribing SQL bodies or UI styling beyond the approved business copy.
