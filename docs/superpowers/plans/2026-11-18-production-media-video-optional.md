# 提交影像视频可选实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (recommended) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让产品影像和版种影像在至少有一张照片时即可提交，视频继续支持上传但不再是必填。

**Architecture:** 沿用现有共享媒体识别、生产单动作和手机影像组件。共享与服务端只校验照片存在，网页动作校验和按钮同步只检查照片，并统一修正流程说明、工作流描述、通知和错误提示。

**Tech Stack:** TypeScript、React、Node.js `node:test`、Playwright、PostgreSQL 业务动作现有测试夹具。

**Spec:** `docs/superpowers/specs/2026-11-18-production-media-video-optional-design.md`

## Global Constraints

- “照片至少一张、视频可选”同时适用于产品影像和版种影像。
- 保留手机入口、角色归属、流程阶段、附件格式、上传失败重试、历史影像权限和已有视频资料。
- 不批量修改历史生产单，不把本规则扩大到 CAD、最终确认图片或其他附件类型。
- 业务文案使用“影像”“产品影像”“版种影像”“照片”“视频”等现有中文名称。
- 保留工作区已有的 `deploy/caddy/Caddyfile`、`contractStatus` 和 `output/` 无关改动。
- 本轮不发布公网。

## Review Focus

- 只有照片、没有视频时，产品影像和版种影像的按钮、前端校验和服务端动作都必须允许提交；分别由网页动作测试、共享媒体测试和后台动作测试覆盖。
- 只有视频、没有照片时，仍必须拒绝提交；由网页动作测试、共享媒体测试和后台动作测试覆盖。
- 没有照片且只有历史空附件时，错误必须仍指向缺少照片；由前端和后台测试覆盖。
- 已保存的视频继续可预览并且与照片一起提交；由现有上传/媒体回归和移动端重试场景覆盖。
- 流程说明、工作流描述、通知和状态提示不能继续把视频标成必填；由模型/共享文案测试和定向文本搜索覆盖。

---

### Task 1: 共享媒体与服务端动作规则

**Files:**

- Modify: `shared/production-media.ts`
- Test: `shared/production-media.test.ts`
- Modify: `api/src/production-order-media-action.ts`
- Test: `api/src/production-mold-actions.test.ts`

**Interfaces:**

- Consumes: 现有 `isProductionImageAttachment`、`productionHasMedia` 和 `applyProductionMediaAction`。
- Produces: `missingProductionSampleMedia` 与 `missingProductionMedia` 在媒体提交/确认动作中只返回 `'photo'` 或 `null`；服务端只有照片的产品影像和版种影像动作成功。

- [ ] **Step 1: 写失败测试**

  - 将共享媒体测试改为断言：只有视频返回 `'photo'`，只有照片返回 `null`，照片加视频返回 `null`。
  - 将后台动作测试改为断言：`submit_mold_photos`、`confirm_mold` 和产品影像提交在只有照片时成功；只有视频时仍返回 `production_order_sample_photo_required`，且不写入生产单。

- [ ] **Step 2: 运行测试确认按旧规则失败**

  Run:

  ```powershell
  npm.cmd run test:shared -- production-media.test.ts
  npm.cmd test --workspace api -- production-mold-actions.test.ts
  ```

  Expected: 只有照片的共享校验仍返回视频缺失，后台动作测试在只有照片场景失败。

- [ ] **Step 3: 最小实现**

  - 在共享媒体缺失判断中保留照片判断，移除视频缺失返回。
  - 保留视频识别函数和视频附件写入能力，不删除历史视频。
  - 保持服务端动作、权限、锁和流程状态转换不变，只让媒体完整性门槛改为照片。

- [ ] **Step 4: 运行测试确认通过**

  Run the two commands above. Expected: shared and API media action tests pass.

### Task 2: 手机提交按钮、上传状态与前端校验

**Files:**

- Modify: `web/src/productionListAction.ts`
- Test: `web/src/productionListAction.test.ts`
- Modify: `web/src/ProductionDetailActions.tsx`
- Modify: `web/src/ProductionSampleCapture.tsx`
- Modify: `web/src/ProductionDetailPage.tsx`

**Interfaces:**

- Consumes: Task 1 的照片必填共享规则；现有 `ready.samplePhoto`、`ready.moldPhoto` 和 `validateProductionListAction`。
- Produces: 前端移动端提交在有照片时可用，视频缺失不再阻塞；只有视频仍提示缺少照片。

- [ ] **Step 1: 写失败测试**

  - 修改 `web/src/productionListAction.test.ts`：产品影像和版种影像的只有照片场景期望 `null`，只有视频仍期望“照片”错误。
  - 增加 `ProductionDetailActions` 的渲染测试或调整现有测试夹具，断言有照片、无视频时“提交”按钮可用。

- [ ] **Step 2: 运行测试确认按旧规则失败**

  Run:

  ```powershell
  npm.cmd run test:web -- productionListAction.test.ts productionMoldConfirmation.test.ts
  ```

  Expected: 只有照片仍被前端校验拒绝，提交按钮仍因视频缺失禁用。

- [ ] **Step 3: 最小实现**

  - `validateProductionListAction` 的媒体分支只检查照片和手机入口。
  - `ProductionDetailActions` 的产品/版种提交按钮只依赖对应照片状态；标题改为“提交产品影像/提交版种影像”或等价中文提示。
  - `ProductionSampleCapture` 将无视频状态显示为“视频可选”，照片仍显示为必需状态。
  - 删除或停止使用前端影像提交对视频状态的必填依赖，保留视频选择、预览和上传。

- [ ] **Step 4: 运行测试确认通过**

  Run the web command above. Expected: targeted web tests pass.

### Task 3: 流程说明、工作流和通知文案

**Files:**

- Modify: `web/src/productionProcessGuideModel.ts`
- Test: `e2e/production-process-guide.spec.ts`
- Modify: `shared/production-workflow-steps.ts`
- Test: `shared/production-workflow-steps.test.ts`
- Modify: `api/src/production-order-notifications.ts`
- Test: `api/src/production-order-notifications.test.ts`
- Modify: `web/src/ProductionTableFieldPanel.tsx`
- Modify: `web/src/productionActionOutcome.ts`
- Modify: `web/src/errorMessages.ts`

**Interfaces:**

- Consumes: Task 1 和 Task 2 的照片必填、视频可选规则。
- Produces: 所有提交影像相关的业务提示统一说明照片必填、视频可选；仅描述已保存附件类型的列表/详情说明继续保留“照片和视频”。

- [ ] **Step 1: 写失败测试**

  - 流程说明测试断言“版种视频”和“产品视频”不出现在必填字段列表，并出现视频可选说明。
  - 工作流描述和通知测试断言提交下一步包含“照片必填、视频可选”的语义，不再断言视频必填。

- [ ] **Step 2: 运行测试确认旧文案失败**

  Run:

  ```powershell
  npm.cmd run test:shared -- production-workflow-steps.test.ts
  npm.cmd test --workspace api -- production-order-notifications.test.ts
  npm.cmd run test:e2e -- e2e/production-process-guide.spec.ts
  ```

  Expected: 旧测试仍看到视频必填字段或旧“照片和视频都需要”文案。

- [ ] **Step 3: 最小实现**

  - 流程说明把视频从 `required` 改为普通说明字段，明确“照片必填，视频可选”。
  - 工作流描述、操作结果、通知和错误映射统一改用该业务语义。
  - 仅在提交动作相关文案中改必填表达；附件查看、导出和预览的“照片和视频”类型说明保持准确。

- [ ] **Step 4: 运行测试确认通过**

  Run the three commands above. Expected: targeted shared, API notification and process guide tests pass.

### Task 4: 移动端回归、文档与交付检查

**Files:**

- Modify: `e2e/production-mobile-media.spec.ts`
- Modify: `docs/开发文档.md`
- Modify: `docs/会话与决策记录.md`

**Interfaces:**

- Consumes: Tasks 1–3 的最终行为和文案。
- Produces: 移动端照片单独提交、照片加视频提交、失败重试和流程说明都有可复现记录；项目文档记录本轮本地结果和未发布边界。

- [ ] **Step 1: 更新并运行失败回归**

  - 调整移动端测试：上传照片后提交按钮应启用；上传视频仍应可选并能随照片一起提交。
  - 运行移动端定向测试，先确认旧断言失败。

- [ ] **Step 2: 完成最小回归**

  - 保留失败上传后文件、重试提交和已保存附件预览检查。
  - 更新开发文档和会话记录，写入日期、已确认规则、修改入口、验证结果和未发布边界。

- [ ] **Step 3: 执行最终验证**

  Run:

  ```powershell
  npm.cmd run test:shared -- production-media.test.ts production-workflow-steps.test.ts
  npm.cmd test --workspace api -- production-mold-actions.test.ts production-order-notifications.test.ts
  npm.cmd run test:web -- productionListAction.test.ts productionMoldConfirmation.test.ts
  npm.cmd run test:e2e -- e2e/production-mobile-media.spec.ts e2e/production-process-guide.spec.ts
  npm.cmd run typecheck
  npx.cmd eslint shared/production-media.ts shared/production-workflow-steps.ts api/src/production-order-media-action.ts api/src/production-mold-actions.test.ts api/src/production-order-notifications.ts api/src/production-order-notifications.test.ts web/src/productionListAction.ts web/src/productionListAction.test.ts web/src/ProductionDetailActions.tsx web/src/ProductionSampleCapture.tsx web/src/ProductionDetailPage.tsx web/src/productionProcessGuideModel.ts web/src/productionMoldConfirmation.test.ts web/src/ProductionTableFieldPanel.tsx web/src/productionActionOutcome.ts web/src/errorMessages.ts
  git diff --check
  ```

  Expected: all targeted tests, typecheck, affected-file ESLint and diff check pass; no公网发布或正式业务资料写入。
