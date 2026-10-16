# 报价优化系统重建

这是报价优化系统的全新重建仓库。当前包含珠宝报价、确认工费、供应商合同、数据管理、运维管理和仪表盘等工作台；各模块的业务范围和待确认项以开发文档及会话记录为准。

阅读顺序：

1. [AGENTS.md](AGENTS.md)：开发和文档维护规范。
2. [docs/开发文档.md](docs/开发文档.md)：项目目标、范围、模块和验证策略。
3. [docs/会话与决策记录.md](docs/会话与决策记录.md)：跨会话的已确认结论、待确认问题和后续动作。
4. [docs/更新发布SOP.md](docs/更新发布SOP.md)：Agent 发公网的固定步骤。不要重新摸发布链路。

旧项目位置：`C:\Users\28400\Documents\报价优化`。旧项目只作为按需参考，不作为新系统的实现约束。

常用验证命令（PowerShell）：

- `npm.cmd run check`：lint、隔离的 API/Web/脚本/Worker 测试、类型检查、构建和 bundle 门禁；构建会清理仓库根 `dist/`。
- `npm.cmd run test:coverage --workspace api`：只运行 `*.test.*` 的 API 覆盖率测试。
- `npm.cmd run test:e2e`：Playwright 桌面与窄桌面冒烟；当前配置使用本机已安装的 Chrome。执行前确认 API、数据库和飞书配置均为隔离测试目标。
- `npm.cmd run db:verify`：只读核验 PostgreSQL 迁移、报价和 outbox 基线；设置 `VERIFY_DB_STRICT_SYNC=1` 时，孤立 pending、死信 job、未知迁移或尚未应用的迁移文件会触发失败门禁。本机可通过 gitignore 的 `deploy/sync-health-baseline.json`（或 `AIBJ_SYNC_HEALTH_BASELINE`）确认已审计的历史积压上限，严格模式只在计数超过该上限或出现迁移漂移时失败，不会删除历史任务；CI 没有该文件，因此仍按 0 上限阻断。设置 `VERIFY_DB_REPORT_PATH` 可保存 JSON 审计报告，`VERIFY_DB_COMMIT_SHA` 可关联提交版本。
- `npm.cmd run db:retry-pending-quote -- --quote-id <uuid>`：只读诊断指定待同步报价；只有人工复核后以 `--apply --confirm <相同 uuid>` 重置唯一匹配的死信创建任务和 outbox，实际同步仍由 Worker 异步执行。
- `npm.cmd run db:archive-dead-letters`：只读统计 `archive_or_ignore` 历史死信；只有人工复核后以 `--apply --confirm <选中条数>` 把匹配 job（及关联死信 outbox）标为 `archived`，并把对应 pending `inbound_events` 标为 `ignored`，不删除行、不调用飞书。归档后必须把 `deploy/sync-health-baseline.json` 的 `dead_letter_jobs` 降到剩余条数。
- `npm.cmd run db:archive-inbound-residuals`：只读统计无对应活任务的 pending 入站事件；只有人工复核后以 `--apply --confirm <选中条数>` 标为 `ignored`，保留幂等键，不删除行、不调用飞书。
- `npm.cmd run db:verify-sync-draft-concurrency`：在隔离临时报价和会话上并发应用同一同步草稿，验证一次成功、一次幂等拒绝以及单份保存记录/outbox/job；仅用于具备真实 PostgreSQL 的受控环境，不纳入普通 PR 门禁。
- `npm.cmd run check:config -- --production`：按生产模式检查数据库、Feishu 凭据、公网地址和 OAuth 回调配置；缺少必需项时以退出码 2 失败。

CI 由 [.github/workflows/quality.yml](.github/workflows/quality.yml) 执行根级质量门禁和双视口 E2E；CI 设置 `E2E_USE_BUNDLED_BROWSER=1` 并安装 Playwright Chromium，本地命令默认继续使用系统 Chrome。数据库 job 会上传带提交 SHA 的 `db-verify-report.json` artifact。真实 PostgreSQL/Feishu 验证不在普通 PR 工作流中自动执行。

普通测试通过 `scripts/run-tests.mjs` 启动，只发现 `*.test.*` 文件；测试模式不加载 `.env`，并清空数据库/飞书连接配置。需要真实数据库或飞书的验证不得混入单元测试门禁。

当前质量风险和后续优化目标见 [代码质量与健壮性评估报告](docs/代码质量与健壮性评估报告.md)。
