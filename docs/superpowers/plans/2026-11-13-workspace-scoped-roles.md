# 人员范围角色升级实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans with bounded parallel workers. Track completed checks here; do not request another approval for the design already confirmed by the user.

**Goal:** 合并只读角色，新增按人员工作台配置的全量资料编辑，优化人员和身份界面。

**Architecture:** 沿用本地角色与已发布策略，新范围表只匹配当前有效角色及对应人员。工作台在真实入口区分全量阅读、资料编辑、原岗位流程办理。

**Tech Stack:** 现有 TypeScript、React、Fastify、PostgreSQL；不新增依赖。

**Spec:** docs/superpowers/specs/2026-11-13-workspace-scoped-roles-design.md

## Global Constraints

- 不发布、不修改正式人员授权、不覆盖工作区其他任务修改。
- 角色代码为 workspace_reader 和 workspace_editor，业务名称为仅阅读和可编辑。
- shared/workspace-scopes.ts 定义 BusinessWorkspaceId、PersonnelWorkspaceScopes = { read: BusinessWorkspaceId[]; edit: BusinessWorkspaceId[] }；四项代码 quotation、production、labor、contract。
- 人员接口、登录资料和权限预览提供 workspaceScopes。人员角色保存支持同时传 workspaceScopes，角色与范围同事务。
- getPolicyRoles 只有命中人员范围时才返回新角色；选定单一模拟身份时只匹配该角色及当前人员对应范围。可编辑包含该工作台全部记录的阅读。
- 新角色只取得资料读写能力；流程动作保持原岗位检查。计算、同步来源字段、附件安全、并发和业务有效性保护保留。

## Review Focus

- 单人范围清空、取消角色和离职后，已有会话、附件入口及保存须立即失效。
- 仅阅读与其他岗位并存时，新增全量可见不能放大原岗位对他人记录的写入与流程权限。
- 模拟角色不能从真实超级管理员继承新角色的全量范围或流程权限。
- 已完成、已作废及合同已下发资料修改仍需正确处理已有关联金额与当前资料，归档文件不覆盖。
- 合同展示的工费或生产来源字段，须用原业务维护入口与规则保存，不能只改合同副本造成上下游分叉。

## Task 1: 范围事实来源与历史兼容

Files: shared/roles.ts、shared/workspace-scopes.ts、api/src/personnel-workspace-scopes.ts、api/src/permission-policies.ts、api/src/personnel-role.ts、api/src/admin-people.ts、api/src/feishu-auth.ts、db/migrations/128_personnel_workspace_scopes.sql，以及相应检查。

- [x] 先补范围输入、无范围拒绝、每个工作台、模拟角色、撤销、历史合并及人员原子保存的失败检查。
- [x] 保存新角色和人员范围；迁移仅转换两个旧只读角色及原范围，保留其他岗位。
- [x] 将有效范围加入登录、人员和预览资料，导航与真实策略采用相同范围。
- [x] 执行共用、人员、策略与隔离数据库检查。

独立审查补强：仅改范围不重建岗位；在职人员不回显停用岗位为有效岗位；离职迁移角色保持停用；模拟范围角色须仍有效。旧申请按同一人员行锁原子授予，只开原工作台，后续管理员决定优先。人员决定和审批均用实际操作时刻；成功授权的通知重试仍核对后续撤权和当前有效范围，保持历史成功记录。最终真实数据库16项、核心组合130项全部通过，无跳过；两项独立复核已关闭。

## Task 2: 珠宝报价

Interfaces: 由 getQuoteScope 增加全量阅读、全量资料编辑标志；只从已限制范围的 getPolicyRoles 取得新角色。

- [x] 先证明仅阅读全量可见但不能写、可编辑跨归属与阶段保存、未授权工作台拒绝、审批动作不增加。
- [x] 覆盖报价字段、计价、明细、图片及对应前端；流程沿用原检查，反馈与草稿保持。
- [x] 执行相关后台、前端与浏览器检查。

报价真实数据库12/12通过；锁后自动补费及上架款选择的撤权窗口均补红绿检查并独立关闭。报价专项、相关回归及桌面/900像素4场景证据保留，不累加重复复验。

## Task 3: 生产数据

Interfaces: 生产角色集接受 workspace_reader、workspace_editor；全量阅读与跨阶段字段编辑独立于流程办理。

- [x] 先证明全量阅读及保存、归属和终态边界、只读拒绝、原岗位流程保护。
- [x] 覆盖列表和手机详情保存、四类图片和现有字段编辑判断，保留同步来源及系统字段限制。
- [x] 执行相关后台、前端与浏览器检查。

生产跨归属、阶段及图片保存、来源保护和手机纯编辑角色已验证；组合岗位评论四个写入口重新按原岗位归属检查，真实数据库44/44及相关回归41/41通过。纯编辑手机补验进程退出0、运行器错误0、端口释放。生产字段说明60项及两宽度浏览器2项通过，截图已目视。

## Task 4: 工费审核与合同下单

Interfaces: 工费和合同角色集接受新角色，各自只从本工作台 getPolicyRoles 取得有效范围。

- [x] 先证明全量阅读与资料保存、现有计算和来源保护、仅阅读拒写及原岗位流程拒绝。
- [x] 为合同可维护字段提供准确保存入口，沿用相关业务值与关联检查，归档文件不覆盖。
- [x] 执行工费、合同及隔离数据库检查。

最终定向143/143、真实数据库14/14通过，无跳过。真实浏览器→后台→隔离数据库贯通保存，合同两宽度截图已目视。流程与下发在全部业务锁后重查当前原岗位、动作及记录范围；合同字段最后合同锁后再复查编辑授权。新增红测先复现7项及涨价2项失败，修正后通过，独立复核关闭。

## Task 5: 人员与身份界面

Interfaces: OperationsUser、AdminPreviewUser 接受 workspaceScopes；保存携带角色及范围；新角色代码与中文标签沿用 Task 1。

- [x] 先补人员保存草稿、范围编辑、失败恢复和身份切换行为检查。
- [x] 人员列表摘要及四行范围配置；顶部短摘要和完整身份展开，角色切换与他人预览分区。
- [x] 桌面及900像素验证正常字号、窗口内滚动、搜索、取消、失败及键盘。

20项模型检查、18个桌面和900像素浏览器场景通过；取消角色收回范围的两种宽度复验通过。四份正常字号截图已目视；证据位于 output/personnel-identity-verified。

## Task 6: 集成与交付

- [x] 组合导航、列表与详情参数；更新权限申请和历史标签兼容，避免旧申请默认全开。
- [x] 类型、相关代码检查、共用与后台完整检查、前端检查及生产构建；既有失败按名记录。
- [x] 用隔离数据库核验迁移与实际读写，独立审查权限边界并修正问题。
- [x] 更新开发文档、会话与长期规则；新增业务正文通过本机检查，明确本地完成与未发布。

最终完整构建、官方后台与任务类型、本轮相关测试类型和页面资源门禁通过。全量后台当轮2782通过、2项人员断言失败后已修且最终组合通过，93项专用条件跳过不记通过；共用/前端全量1349通过、5失败，最后20项定向重验16通过、4失败，固定状态列已通过。仍失败为工费导出字段顺序、生产列表/导出字段对照、断网建单提示、登录恢复请求编号，未擅改并行实现或无关断言。全量lint当轮0错误12既有警告，最终相关代码lint无错误或警告。证据：

- `.tmp/workspace-scopes-core-integrated-final.log`
- `.tmp/production-duplicate-fix-20261113/aibj-duplicate-test-uiQiaG/tests.log`
- `.tmp/production-duplicate-fix-20261113/aibj-duplicate-test-7nRy1T/tests.log`
- `.tmp/production-comment-scope-green.log`
- `.tmp/labor-contract-final-targeted.log`
- `.tmp/contract-lock-postgres-final.log`
- `.tmp/workspace-scopes-tests-typecheck-final.log`
- `.tmp/workspace-scopes-api-worker-typecheck-final.log`
- `.tmp/workspace-scopes-build-final.log`
- `.tmp/workspace-scopes-bundle-final.log`
- `.tmp/workspace-scopes-known-failures-final.log`

开发文档、会话与长期规则已同步，本轮新增业务正文检查无命中、无豁免，最终差异检查通过。未改正式人员授权或业务资料，未提交、未发布、未发送真实通知；其他任务的工作区变更保留。
