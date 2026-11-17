# 确认做大货重新确认版种实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** 确认做大货时明确重选版种，并使新大货单按所选流程办理。

**Architecture:** 现有办理请求已有布尔选择能力；前端补齐必选，后台在原事务中验证并保存。将已有转大货复制代码从过大的动作模块抽到独立模块，后续继续用现有合同下发分流。

**Tech Stack:** 现有 React、TypeScript、Node 测试、Playwright、PostgreSQL；不增加依赖。

**Spec:** `docs/superpowers/specs/2026-11-17-sample-bulk-mold-design.md`

## Global Constraints

沿用中文业务名称、已有权限与测试隔离；只改本任务文件，不覆盖工作区其他未提交工作；不更正正式资料、不发布公网。

## Review Focus

- 未传、空值或字符串选择须拒绝，明确“不需要”有效。
- 原单存在旧版种选择和影像时，新单须使用本次选择且重新办理。
- 批量不同单据选择独立，失败重试保留，成功项不重复办理。
- 取消后重新打开须重新选择；忙碌与键盘不能绕过必选。
- 新单合同下发后的实际分流及时间线须符合本次选择。

## Task 1：先复现缺口并完成保存规则

- [x] 后台增加缺失／非法选择及本次真／假覆盖旧值的行为测试，运行确认失败。
- [x] 从 `api/src/production-order-actions.ts` 抽出独立转大货模块，增加数量和版种校验；保存新单选择与创建审计，保留来源分流及原事务。
- [x] 运行转大货、原动作、版种流程及权限相关回归。

## Task 2：所有现有办理入口与说明一致

- [x] 增加列表及批量校验和浏览器复现，确认未选无法办理。
- [x] 修改 `ProductionBulkQuantityDialog`、`ProductionDetailActions`、`ProductionListActionFields`、`ProductionBatchSubmitCard`、`productionBatchSubmit` 和批量调用，增加独立、无默认值的选择。
- [x] 同步办理摘要和 `productionProcessGuideModel`，更新原数量弹窗的键盘回归。
- [x] 桌面、900像素及手机详情核对需要／不需要、取消、失败重试、批量隔离和正常字号截图。

## Task 3：验收与记录

- [x] 运行相关和全量前后端测试、类型、修改代码检查、网页构建及差异检查；实库专项采用已迁移的隔离结构。
- [x] 独立复核本任务差异及风险，记录实际执行与未执行边界。
- [x] 更新开发文档、会话记录和长期规则，业务可见正文通过本机术语检查；本地完成与公网发布分别汇报。

## 验证记录

相关70项、已迁移隔离数据库4项、网页1193项及共享规则223项通过；浏览器按场景与窗口去重102项最终均有通过结果。前后端类型与构建、修改代码、包体及差异检查通过；实际流程说明正文和业务说明术语检查通过。独立静态复核未发现本轮具体缺陷。

后台全量两轮均有同期图片模块失败，不记全通过：首轮3146项为2950通过、2失败、194跳过；第二轮3153项为2957通过、1失败、195跳过。对应图片文件单独复验14项、5项通过；未改其实现，具体失败名称及边界见会话记录。本轮未发布、未执行正式数据或真实外部写入，临时数据库已停止。
