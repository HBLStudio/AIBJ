# 系统下单工费关联恢复 Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this focused bug fix.

**Goal:** 从报价下单的本地生产单进入工费时，自动关联准确的下单来源报价。

**Architecture:** 供应商确认将生产单已保存的 `quote_id` 传给本地工费创建函数。复用工费既有 `关联报价ID`（飞书记录 ID）和 `labor_fee_confirmations.quote_id`（本地 UUID）关联方式，详情及明细沿用现有加载流程。

**Tech Stack:** TypeScript、PostgreSQL、node:test。

**Spec:** 本轮用户要求、`docs/开发文档.md` 的生产与工费既有规则；只读证据 `.tmp/production-labor-quote-diagnosis.json`。

## Constraints

- 根据生产单来源关系关联；跟单修改 SKU 不影响，不按 SKU 推断。
- 人工已选的报价优先，撤回重提保留关联和已保存明细。
- 无来源、来源删除或无飞书记录 ID时不伪造关联，不阻止已有本地流程；本地来源 UUID 有效时仍保存外键。
- 只恢复关联，不自动送审、改价或覆盖明细；没有用户发布要求，不发布。
- 保留共享工作区其他修改；截图指定单及其他历史单仅只读核对，真实数据修补不与代码修复混同。

## Steps

- [x] 新建定向回归：原始报价自动关联、SKU 改名、人工关联保留、撤回重提、无来源/删除/缺少外部 ID、数据库失败。
- [x] 运行并确认缺失关联的失败，再最小修复 `production-order-submission.ts` 和 `local-labor-record.ts`。
- [x] 运行工费建单/撤回/明细/合同相邻回归（137/137）、API 类型检查、定向 lint；真实只读来源配模拟写入验证 13 行明细读取。
- [x] 独立复核无 P1/P2，复跑 33/33；更新开发文档和会话记录，任务差异检查通过；保留真实写入/并发及浏览器专项未验证边界。
