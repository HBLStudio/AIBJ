# 工费金额与同步可靠性实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** 修复用户已同意开始处理的前三项优化：批量金额重试不重复扣加、飞书新报价出站保持最新业务值、工费同步明细不越过最新审批与归属条件。

**Architecture:** 沿用 Fastify/PostgreSQL/Worker/React。批量金额使用事务内操作回执，前端保留原操作键以恢复未确认结果；新报价出站按记录串行执行并依据最新本地值收敛，只有对应变更送达后清理 pending；工费明细同步在同一写事务中锁定和重验目标。

**Tech Stack:** TypeScript、React、Fastify、PostgreSQL、Node test runner、Playwright。

**Spec:** `docs/会话与决策记录.md` 的“2026-11-06 - 当前项目优化复查”前三项；用户随后明确“好的开始做”。技术拆分由本轮实施确定，未改变审批、金额、角色或外部字段规则。

## Global Constraints

- 当前 checkout 只有上轮审查文档修改，继续使用；不发布、不推送、不操作正式库或飞书。
- 用户身份仅用 union_id；所有飞书记录请求继续带 user_id_type=union_id。
- 本地成功结果必须保留；部分失败和不确定响应可重试且不重复增减。
- 只增加向前兼容的迁移文件，不修改已执行迁移；在隔离数据库验证，正式应用留待发布。
- 大型文件的新职责抽到独立模块；独立工作范围不得覆盖他人未完成修改。

## Review Focus

- 第一个字段已提交、第二个字段断线，以及整个响应丢失后的重试，都不能重复增减。
- 相同键不同用户/不同内容不得复用回执；事务回滚不留下成功回执。
- 不同任务修改不同字段时不能为消除旧值而丢掉其他字段；并发新保存不能被旧成功清掉 pending。
- A→B→A 必须产生三个逻辑变更；同一请求重放仍只生效一次。
- 同步明细的初检后发生送审、改派、删除、材质款式变化，必须拒绝陈旧写入并保留现有数据。

## Task 1：批量金额重试

**Files:** `api/src/labor-batch-final-results.ts`、独立操作回执模块及测试；`db/migrations/119_labor_batch_final_requests.sql`；`web/src/LaborWorkspace.tsx`、`LaborBatchFinalResultsDialog.tsx`、独立批量执行 hook/模型及测试；相关 E2E。

**Interfaces:** 沿用 POST `/api/labor-fee-confirmations/batch/final-results` 的逐条结果；新增稳定请求标识及每条回执，明确混合字段操作与部分失败语义。前端只对未知/失败部分保留原标识，明确新操作才换键。

- [x] 先复现部分成功及丢响应后同键重试、不同内容复用键、事务回滚。
- [x] 实现事务内回执与增减原子性，保持现有角色、状态、金额和合同变更规则。
- [x] 抽出前端批量执行职责，失败仍刷新已提交结果，保留可恢复操作且禁止同时重复提交。
- [x] 定向 API/Web 测试和双视口浏览器验证通过。

## Task 2：飞书新报价出站一致性

**Files:** `worker/src/job-handlers.ts`、独立新报价出站处理模块/测试、必要的记录执行锁与领取策略；`api/src/labor-link-quote.ts`、`labor-outbox.ts` 及相关测试。

**Interfaces:** `feishu.new_quote.update` 保留既有 payload 兼容；独立处理函数接收 Pool、配置和任务，只同步允许字段。出站锁保护同一外部记录，成功判定须确认没有未送达更新。关联变更按本次事务版本生成键。

- [x] 先复现旧失败→新成功→旧重试的最终值，以及 A→B→A 入队遗漏。
- [x] 实现按记录串行、最新字段投影与可靠完成状态；不能静默丢弃不同字段的旧操作。
- [x] 为关联变更使用可区分操作发生次数的持久化键，补事务内状态复核。
- [x] 覆盖并发保存、缺失/删除记录、外部超时/失败和重复执行；Worker/API 回归通过。

## Task 3：同步明细事务内复核

**Files:** `api/src/labor-sync-apply.ts`、`labor-sync-routes.ts`、`labor-detail-target.ts`、`labor-detail-save.ts`、`new-quote-workspaces.ts`、相应测试与前端错误提示。

**Interfaces:** 同步写函数携带真实 session.unionId 和当前角色，事务内以当前目标字段计算；错误使用现有 `labor_status_changed` 或明确 409，前端保留可读提示。

- [x] 先测试初检后送审、改派、删除、材质款式变化时拒绝写入。
- [x] 复用生产关联→生产报价/工费→明细的锁顺序；事务内重新读取目标、权限和计算字段。
- [x] 保留历史关联、明细、备注复制与审计行为，失败完整回滚。
- [x] 工费同步与普通保存、审批、明细回归通过。

## Task 4：合并验证与交付

- [x] 在无正式环境配置的隔离 PostgreSQL 中验证迁移、并发、幂等和状态冲突。
- [x] 完成 lint、类型检查、受影响回归、构建及关键 UI 验证；失败如实记录并修正相关问题。
- [x] 独立代码审查后修复有依据的问题，更新开发文档及会话记录。
- [x] 交付已验证的本地修改，注明待应用迁移与未执行验收；不发布公网。

## Review Follow-ups

- [x] 本地涨价工费挂接后的出站按真实目标映射定位；入站回声按原 ID 更新，保留来源元数据，不创建影子记录重定向 link。
- [x] 旧页面实例迟到回调不得覆盖或删除新批量操作恢复项；认领发生在 React 提交后，写入/清理同时校验持有者和操作身份。
- [x] 工费来源可见性与备注内容在同一 SQL 快照读取，来源改派/删除拒绝并回滚；不引入来源行锁的双向同步死锁。
- [x] 修正合同导出与出站的反向行锁；真实 PostgreSQL 先复现 40P01，再验证相同交错完成。
- [x] 完成 634 项常规回归、单独 19 项挂接/回声数据库测试、30 个明细数据库场景、16 项双视口浏览器测试及最终构建检查；隔离数据库已停止。
