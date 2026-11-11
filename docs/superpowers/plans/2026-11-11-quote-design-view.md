# 珠宝报价设计部视图实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 新增设计部视图并恢复全部视图原有排序。

**Architecture:** 沿用报价分类栏和同一数据范围，以分类值选择默认排序。后台先排序再分页，前端不重排页面数组；共用顺序及其他流程视图保持。

**Tech Stack:** 现有 TypeScript、React、Fastify、PostgreSQL、Node 测试与 Playwright。

**Spec:** `docs/superpowers/specs/2026-11-11-quote-design-view.md`

## Global Constraints

- 不按部门扩大或缩小权限；不修改正式业务数据；不发布。
- 保留工作区其他任务的改动，仅修改本需求相关文件。
- 共用顺序不迁移；「全部」恢复旧规则；手动排序优先。

## Review Focus

- 复制后创建时间与共用位置不一致：两视图应给出不同且各自正确的顺序。
- 提交时间、加急时间及创建时间实时改变：全部重新加载，设计部按既有分组及共用位置处理。
- 同批与空时间：全部保留旧同批行序及空提交时间置后。
- 设计部的数量、筛选、全选及刷新：沿用全部范围，不能被当成流程状态过滤。
- 状态子视图：报价审核及审核通过按各自已确认时间排序。

## Task 1: 两视图与排序

- [x] 为 `api/src/quote-list-routes.test.ts`、`api/src/quote-list-order.postgres.test.ts`、`web/src/quoteListEventPatch.test.ts` 补失败回归，新增浏览器视图验收。
- [x] 确认设计部入口缺失、全部仍使用共用位置、设计部事件误判的失败。
- [x] 修改 `api/src/quote-list-order.ts` 及路由，接受设计部分类并选用默认顺序；恢复创建批次相关读取。
- [x] 修改 `web/src/QuotationWorkspace.tsx` 分类栏及 `web/src/quoteListEventPatch.ts`；设计部计数沿用全部。
- [x] 将旧共用顺序验收迁入设计部，新增全部真实时间、同批、分页、身份及空值数据库验收。
- [x] 运行定向测试、隔离数据库及桌面/窄屏浏览器；运行根级类型及修改源码检查、相关全量测试。
- [x] 更新开发文档、会话记录和长期排序规则，正文术语检查及截图目视核对；复核本任务差异。

## 验证记录

定向24/24、隔离数据库10/10、前端1025/1025；桌面4/4、窄屏独立复验4/4；根级类型与定向代码检查通过。后端全量首轮2320通过、2失败、6跳过，失败两组随后单独14/14通过，未重记全量结果。独立只读复核无阻塞；完整证据及边界见会话记录。未提交、未发布。
