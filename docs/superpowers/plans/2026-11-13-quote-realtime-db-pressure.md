# 报价实时更新数据库压力优化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 降低报价实时更新在集中到达时对共享数据库连接池的占用，避免实时读取把普通报价详情请求排队到前端 15 秒超时。

**Architecture:** 在每条报价 SSE 连接内建立按记录编号合并的异步队列，同一记录只保留最新事件并按顺序读取，连接关闭时清空待处理事件。所有报价、供应商花名册和预识别实时事件共用一个小型异步读取上限，实时读取最多使用配置连接池的一部分，给详情、列表和保存请求保留资源；原有事件后的会话、权限和测试范围复核全部保留。

**Tech Stack:** TypeScript、Node.js `node:test`、Fastify SSE、PostgreSQL `pg.Pool`。

**Spec:** `docs/会话与决策记录.md` 中 2026-11-13「报价详情加载超时截图只读核验」及 `docs/开发文档.md` 中报价 SSE 长连接安全边界。

## Global Constraints

- 先写能复现问题的失败测试，确认红灯后再修改生产代码。
- 不以延长浏览器等待时间替代后台排队治理。
- 不直接把数据库连接池扩大到排队数量；实时读取必须给普通业务请求保留连接。
- 保留初始权限检查、每次实时发送后的权限复核、定时权限复核及测试／正式范围隔离。
- 测试使用合成会话、隔离对象或内存替身，不修改正式业务资料。
- 用户未明确要求发布公网，本轮只做本地代码、测试和文档，不发布、不重启正式服务、不发送更新通知。

## Review Focus

- 同一记录在短时间内收到多个事件时，只处理最新事件，且较新的事件不能被旧事件覆盖；测试：同一 SSE 连接的重复事件只触发一次读取并发送最新动作。
- 不同记录同时更新时，连接内事件按顺序处理，不能并行占用同一连接；测试：第一条读取挂起时第二条只进入待处理队列。
- 多条 SSE 连接同时收到事件时，实时读取总并发不能超过保留后的上限；测试：多个连接共享读取限制并在任务结束后释放槽位。
- 事件读取期间会话、角色或测试范围变化时，不能发送已经失效或越权的报价内容；测试：读取后复核失败立即关闭或发送匿名范围变化事件。
- 连接关闭、读取失败和重复事件不能留下待处理任务或未处理的拒绝；测试：关闭后不再启动新读取，失败后队列仍能继续处理后续最新事件。

---

### Task 1: 抽取可合并事件队列和实时读取限制器

**Files:**
- Create: `api/src/quote-sse-queue.ts`
- Test: `api/src/quote-sse-queue.test.ts`

**Interfaces:**
- Produces `createCoalescingEventQueue<T>(getKey, handler, onError?)`，返回 `{ enqueue, stop }`；同一 key 的待处理值被最新值替换，handler 同一时间最多运行一个。
- Produces `createAsyncTaskLimiter(limit)`，返回 `{ run }`；所有 `run` 任务共享 active 上限，任务完成或失败后释放槽位。

- [ ] **Step 1: Write the failing tests**

  在 `api/src/quote-sse-queue.test.ts` 中添加：

  - `coalesces repeated events by key and keeps the newest event`：第一条 handler 挂起期间再次入队同 key，断开闸门后只处理第一条和最新一条，中间事件不执行。
  - `serializes different keys on one connection`：第一条 handler 挂起期间入队第二个 key，确认第二条在第一条结束前未开始。
  - `stops queued work without starting it`：停止队列后入队和已有待处理项都不再执行。
  - `limits shared asynchronous tasks and releases a slot after rejection`：并发提交 4 个任务，限制为 2，最大活动数为 2；其中一个失败后后续任务仍能运行。

- [ ] **Step 2: Run the new tests to verify they fail**

  Run: `npm.cmd exec -- tsx --test api/src/quote-sse-queue.test.ts`

  Expected: FAIL because `api/src/quote-sse-queue.ts` does not exist.

- [ ] **Step 3: Implement the two small utilities**

  在 `api/src/quote-sse-queue.ts` 中实现：

  - 用 `Map<string, T>` 保存每个 key 的最新待处理事件，用一个 pump 循环保证同一队列的 handler 串行；`stop()` 设置停止状态并清空 Map，不取消已经开始的 handler。
  - 用 FIFO 等待队列和 active 计数实现异步限制器；`run()` 返回原任务结果，任务抛错时把原错误传给调用方并继续调度下一个等待任务。
  - 对非法并发上限立即抛出可识别错误；不增加重试、永久缓存或跨权限范围的数据缓存。

- [ ] **Step 4: Run the utility tests to verify they pass**

  Run: `npm.cmd exec -- tsx --test api/src/quote-sse-queue.test.ts`

  Expected: PASS，且没有未处理 Promise 拒绝。

### Task 2: 把报价 SSE 路由接入合并队列和共享读取上限

**Files:**
- Modify: `api/src/quote-sse-routes.ts`
- Modify: `api/src/quote-sse-routes.test.ts`
- Modify: `api/src/quote-sse.test.ts` only if a new permission boundary needs a focused unit assertion

**Interfaces:**
- Consumes Task 1 的 `createCoalescingEventQueue` 和 `createAsyncTaskLimiter`。
- `registerQuoteEventRoutes` 内为当前 API 进程创建一个共享实时数据库任务限制器；每条 SSE 连接创建独立的报价、预识别和供应商事件队列。

- [ ] **Step 1: Add the failing route regression test**

  扩展 `openStream` 测试替身，使报价查询可以挂起并统计并发；添加：

  - `SSE coalesces repeated quote updates while one read is in flight`：同一连接连续发送同一报价三次，第一条读取挂起期间只允许一条读取，恢复后只发送首条正在处理事件和最后一条最新事件。
  - `SSE shares a bounded database read limit across connections`：三条连接同时收到事件时，连接池上限为 4 的配置只允许 2 条实时读取进入数据库，第三条等待。
  - `SSE permission revalidation still runs after the coalesced read`：最新事件读完后撤销会话或范围，确认不泄露报价内容。

  先运行目标测试，确认当前实现会出现并发读取或额外发送，从而稳定红灯。

- [ ] **Step 2: Run the route regression test to verify it fails**

  Run: `npm.cmd exec -- tsx --test api/src/quote-sse-routes.test.ts`

  Expected: 新增的重复事件场景 FAIL，失败原因是当前 `send` 被通知回调并发调用。

- [ ] **Step 3: Integrate the queue and limiter**

  在路由中：

  - 把 `send`、`sendPreRecognition` 和供应商失效通知改成队列 handler；报价 key 使用 `localId || recordId`，预识别 key 使用 `jobId`，供应商失效使用固定 key。
  - 对需要数据库读取的 handler 包在共享 limiter 的 `run()` 中；并发上限按 `DB_POOL_MAX` 保留至少两个连接，且最高不超过 4 个实时读取任务：`Math.max(1, Math.min(4, config.DB_POOL_MAX - 2))`。
  - 在 `cleanup()` 中先停止队列，再取消订阅和结束响应；handler 每次写响应前继续检查 `closed`、响应状态和权限复核结果。
  - 保留现有 `loadQuoteSsePayload` 的范围判断、测试记录判断、读取后 `revalidate()`、25 秒权限复核和越权时匿名 `quote.scope_changed` 行为。
  - 仅增加低频 debug 级别的合并／排队诊断信息（若路由日志接口可用），不在每个普通事件上写高频业务日志。

  队列停止后的待处理事件清理由 Task 1 的 `stops queued work without starting it` 单元测试覆盖；路由沿用原有客户端关闭清理，并在响应关闭和请求中止事件上保持幂等清理。

- [ ] **Step 4: Run the focused API tests**

  Run: `npm.cmd exec -- tsx --test api/src/quote-sse-queue.test.ts api/src/quote-events.test.ts api/src/quote-sse.test.ts api/src/quote-sse-routes.test.ts api/src/supplier-roster-events.test.ts`

  Expected: PASS；权限撤销、测试范围和供应商失效已有断言仍通过。

### Task 3: 回归检查、文档和本地交付记录

**Files:**
- Modify: `docs/开发文档.md`
- Modify: `docs/会话与决策记录.md`

- [ ] **Step 1: Run the scoped verification**

  Run:

  - `npm.cmd run typecheck --workspace api`
  - `npm.cmd run lint -- api/src/quote-sse-queue.ts api/src/quote-sse-queue.test.ts api/src/quote-sse-routes.ts api/src/quote-sse-routes.test.ts api/src/quote-events.ts api/src/quote-sse.ts`
  - `npm.cmd run test:coverage:check --workspace api`
  - `git diff --check`

  Expected: 新增测试、API 类型检查、相关代码检查和差异检查通过；若仓库既有全量失败，按文件和原因记录，不改写为全仓通过。

- [ ] **Step 2: Update the development documentation**

  记录已实现的实时事件合并、共享读取上限、权限复核边界、上限取值方式和未改变的前端 15 秒超时；明确详情超时的历史唯一根因仍未完全证明，不能用单元测试替代真实高并发隔离压测。

- [ ] **Step 3: Update the session record**

  记录日期、状态、改动文件、失败测试到通过的证据、类型／lint／差异检查结果、是否使用隔离数据、是否进行真实并发压测，以及本轮未发布公网、未重启正式服务、未修改硬件。

- [ ] **Step 4: Inspect final diff and report**

  Run: `git status --short; git diff --stat; git diff -- api/src/quote-sse-queue.ts api/src/quote-sse-queue.test.ts api/src/quote-sse-routes.ts api/src/quote-sse-routes.test.ts`

  Expected: 只包含本任务相关源码、测试和文档改动；保留工作区原有 `deploy/caddy/Caddyfile` 修改及 `output/` 未跟踪内容，不覆盖或清理。
