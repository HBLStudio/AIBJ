# Agent 更新发布 SOP

给 Agent 的操作手册。用户说「发公网 / 发布 / 切流 / 上线」时**先读本文再执行**，不要重新摸项目、不要翻完整开发文档、不要发明另一套发布方式。

协议、排空、Watcher、WinSW 原理见 `deploy/README.md`。本文只写**这次怎么发、发完怎么验、卡住怎么办**。拓扑或命令变了，必须同步改本文。

## 1. 不要再查的固定事实

| 项 | 值 |
| --- | --- |
| 仓库 | 逻辑路径 `C:\Users\28400\Documents\ChatGPT\AIBJ`（NTFS junction → 物理目录 `D:\AIBJ`）。发布命令仍 `Set-Location` 该 C 路径，不要改写成 D；不要改 WinSW / Caddyfile / `state.json` 里的 C 路径 |
| 公网 | `https://mongo.u622068.nyat.app:19092` |
| 本机入口 | Caddy `127.0.0.1:8780` |
| 蓝/绿 API | `127.0.0.1:8791` / `127.0.0.1:8792` |
| Vite | `127.0.0.1:5174`，仅本机调试，**不是**公网入口 |
| FRP | 樱花 AIBJ2 → `8780`。**发布不改 FRP** |
| 常驻服务 | WinSW `AIBJ-Caddy`、`AIBJ-Watcher`（`delayedAutoStart=true`）。不要另起 API/Worker 服务。掉电/重启后 Caddy+Watcher 延迟自启，Watcher 先确保本地 PostgreSQL `127.0.0.1:55432` 可达，再 Recover 拉起活动 API/Worker |
| 互斥锁 | `Global\AIBJ-Publish`（发布/回滚/恢复/维护/Watcher 共用） |
| 维护窗口 | `deploy/maintenance.json`（gitignore）。存在时禁止 Publish/Rollback/Recover 拉起 API/Worker；进出见第 9 节 |
| Caddy | `C:\ProgramData\AIBJ\caddy\caddy.exe` |
| Node | `C:\Program Files\nodejs\node.exe` |
| npm | 必须用 `npm.cmd`，且与上面 Node 同目录 |
| PowerShell | `pwsh.exe`（7+）。不要用 Windows PowerShell 5。**发布在当前未提权会话里直接跑**，不要 UAC，不要另开管理员窗口 |
| 进程身份 | `scripts/windows/AIBJ-ProcessIdentity.ps1`：CIM 命令行为空时用 NtQuery class 60。未提权即可核对 API/Worker 入口 |
| 活动状态 | `deploy/state.json`（gitignore，以磁盘为准） |
| 事务文件 | `deploy/state.json.transition.json` 存在 = 上次切流未收敛 |
| 死信基线 | `deploy/sync-health-baseline.json`（gitignore）。当前已审计上限死信 **0**。2026-09-17 已把剩余 19 条按 `remaining` 标为 `archived`，未 DELETE。**禁止静默 SQL DELETE 死信**；已确认的 `archive_or_ignore` 或 `remaining` 走 `db:archive-dead-letters`，归档后下调基线 |
| 业务文件 | 仓库根 `data\`。发布脚本会把 `BUSINESS_DATA_DIR` 写成该绝对路径 |
| 磁盘清理 | Publish/Rollback 成功后、Watcher 健康后调用 `Cleanup-AIBJDisk.ps1`（保留最近 3 个 release、清理 7 天外未在用日志）。媒体缓存上限与 `ops.disk.retention` 随新 API/Worker 生效。清理禁止 `Stop-Process` |

**当前 release / 端口不要用会话记忆。** 每次发布前读 `deploy/state.json` 的 `releaseId`、`apiPort`。目标端口 = `{8791,8792}` 里不是 `apiPort` 的那个。

## 2. 什么时候发、什么时候不发

**只在用户明确要求把改动发到公网时执行。** 代码改完、测试过、会话记录写「本轮未发公网」都不够。

不要发：

- 用户没说发公网
- 相关测试没过，或 `tsc`/构建已知会失败
- `state.json.transition.json` 还在
- 死信/孤立 pending 超过基线，且用户没授权处理
- 破坏性迁移（删列/删表/改类型/非空）。蓝绿发布会强制 `AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS=0`
- 需要改 FRP、WinSW、Caddy 监听、OAuth 回调域名
- `deploy/maintenance.json` 还在（先 `Exit-AIBJMaintenance.ps1`）

有多种合理解释（例如只验本机、还是切公网）时先问用户，不要静默选择。

## 2.1 每次更新的 GitHub 与通知闭环

凡是本轮需要保留或交付的代码、脚本、配置、迁移或文档变更，完成验证后必须同时完成 GitHub 更新和通知，缺一不可：

1. **更新 GitHub**：在当前协作分支提交变更，并推送到对应的 `origin` 分支。会话记录必须写明提交短 SHA、分支和推送结果。`git push` 失败时，不得把本轮更新标记为完成。
2. **发送通知**：向飞书群「报价组流程梳理」发送简明更新通知，至少包含用户可见改动、GitHub 提交短 SHA 或提交链接、验证结果，以及是否已经发布公网。更新内容必须清晰列出，并使用 `1、2、3、4` 的编号逐项说明；有超过四项时继续顺序编号，不得合并成含糊的概括句。通知失败时记录失败原因并重试，直到有明确的成功回执或明确记录为待处理。
3. **区分发布状态**：GitHub 已推送不代表公网已发布。未要求或未完成公网发布的改动，通知中必须明确写「未发布公网」，不得使用「已更新发布」措辞或伪造 `releaseId`；这类通知不得调用 `notify:release`。
4. **公网发布合并通知**：本轮同时完成公网发布时，`Publish-AIBJ.ps1` 发出的版本卡片可作为本轮通知，但 `-ReleaseNotes` 或 `-ReleaseNotesFile` 必须带本轮 GitHub 提交短 SHA 或提交链接。输出 `Notified` 或 `Already notified` 后不得再发送重复通知。

只有明确属于隔离演练、回滚或用户明确要求不发通知的操作，才可以按本文对应例外处理；用户明确要求不发通知时，必须在会话记录中写明原因。

## 3. 发布前（快速确认，只读）

工作目录必须是仓库根。下面命令可一次跑完。

```powershell
Set-Location C:\Users\28400\Documents\ChatGPT\AIBJ

$statePath = 'deploy\state.json'
$transitionPath = 'deploy\state.json.transition.json'
if (Test-Path $transitionPath) { throw 'Unfinished transition exists. Recover first, do not publish.' }
$state = Get-Content -Raw $statePath | ConvertFrom-Json
$livePort = [int]$state.apiPort
$targetPort = if ($livePort -eq 8791) { 8792 } else { 8791 }
Write-Output "liveRelease=$($state.releaseId) livePort=$livePort targetPort=$targetPort"

. .\scripts\windows\AIBJ-ProcessIdentity.ps1
function Describe-Port([int]$Port) {
  Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object {
      "port $Port PID $_ $(Get-AibjProcessCommandLine $_)"
    }
}
Describe-Port $livePort
Describe-Port $targetPort
```

解释结果：

1. **live 端口**上的进程命令行必须含 `releases\<当前 releaseId>\dist\api\src\index.js`。对不上就停，先恢复，不要发。
2. **target 端口必须空闲。** 若被 `tsx` / `dev:api` 占用：那是本机调试 API，**不是**当前活动 release。停掉该调试进程后再发。不要杀 live 端口上的生产 API。Vite `5174` 可留着。
3. 正式发布直接进入第 4 节，`Publish-AIBJ.ps1` 会强制执行一次完整只读预检。不要例行在外面再跑一遍相同预检。只有需要提前定位环境问题时，才单独运行下面命令；这不替代发布入口内的预检：

```powershell
pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Test-AIBJDeployment.ps1 `
  -CaddyExe C:\ProgramData\AIBJ\caddy\caddy.exe `
  -NodeExe "C:\Program Files\nodejs\node.exe"
```

预检失败常见原因见第 7 节。不要加 `-SkipPreflight`。

本轮改动相关的 lint / 单测 / `npx.cmd tsc -b` / 必要 Playwright 必须已经通过。根级 tsc -b 检查 Web、API 和 Worker 的生产构建源码；测试套件由工作区测试命令运行，结果另行确认。发布脚本会 `npm.cmd run build`，Web 的 `tsc -b` 失败会整次失败且不切流。

**复用已经验收的同一源码快照。** 发布前先核对已有验证记录及源码内容，已通过且之后没有改动的相关 lint、单测、类型检查和浏览器回归不重复跑；提交 SHA 相同但存在未提交改动，不算同一快照。只有新变更及受影响范围需要复验，必要的全量验证在开发验收阶段完成。失败后先复现和修复失败项，再做受影响回归；不要因进入“发布”阶段重新跑整套无关测试、重新阅读整个项目或在外面重复完整构建。构建、兼容迁移、严格数据库核验及切流门禁仍由唯一发布入口执行，不使用任何跳过参数。

## 4. 发布（唯一入口）

```powershell
Set-Location C:\Users\28400\Documents\ChatGPT\AIBJ
pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Publish-AIBJ.ps1 `
  -CaddyExe C:\ProgramData\AIBJ\caddy\caddy.exe `
  -NodeExe "C:\Program Files\nodejs\node.exe" `
  -ReleaseNotes '本版用户可见改动的简明摘要'
```

Agent 调命令时超时至少 **15 分钟**（构建 + 迁移 + 就绪 + 最多 90 秒排空）。**必须在当前未提权 `pwsh` 里直接执行**上述 `-File` 命令；不要 `Start-Process`、不要 `-Verb RunAs`、不要另开可见管理员窗口。弹出 UAC 就是走错了。未提权时 CIM `CommandLine` 为空是预期现象，身份检查已回退到 NtQuery，不要为此提权。

成功标志，脚本打印类似：

```text
Published release: C:\Users\28400\Documents\ChatGPT\AIBJ\releases\<yyyyMMdd-HHmmssfff>
Active API: 127.0.0.1:<targetPort> (PID ...)
New Worker PID: ...
```

`-ReleaseNotes`（或 `-ReleaseNotesFile`）必填，写本轮用户可见改动，并带 GitHub 提交短 SHA 或提交链接；更新内容必须按 `1、2、3、4` 清晰逐项列出，有超过四项时继续顺序编号。不要写端口、PID、排空或令牌。含单引号时改用 `-ReleaseNotesFile`。脚本在切流成功后把说明写入 `releases\<id>\RELEASE_NOTES.txt`，再向飞书群「报价组流程梳理」发一张卡片（版本、硬刷新、按编号列出的更新内容、GitHub 提交、打开系统）。不再按角色私聊超级管理员、报价员或老板。发信失败只告警，不回滚已切流；只有输出里没有 `Notified` 也没有 `Already notified` 时，才按打印的 `npm.cmd run notify:release -- ...` 重试。同一 release 已有回执时命令不会再向飞书发卡片。**仅当用户明确说不要发通知时**才加 `-SkipNotify`；输出 `Skipped notify of release <id>` 后禁止再跑 `notify:release`。隔离演练不发、不要求说明。回滚不发。AIBJ2.0 机器人必须仍在该群。

脚本会：生产配置检查 → 构建 → 向后兼容迁移 → 严格 `db:verify` → 复制 `releases\<id>` → 在空闲蓝/绿端口起候选 API/Worker → Caddy reload → 连续 3 轮 `/readyz` + `/api/auth/config` + `/` → 提交 `state.json` → 排空旧实例 → 飞书群「报价组流程梳理」提醒。不要手工 `npm run build` 再拷目录，不要改 Caddyfile，不要重启樱花。

资源准备由 `scripts/stage-release.mjs` 执行：后端及本次 Web 构建独立复制，历史静态资源在同卷 NTFS 上通过硬链接复用，跨卷或不支持链接时回退复制。旧资源的可用范围不减少；覆盖当前文件前先解除目标链接，禁止原地覆盖历史链接而改坏旧 release。删除旧 release 只移除其目录项，不影响新 release 中的资源。不要手工清理历史 chunk。

WPS图片助手安装包随 Web 构建自动生成并进入 `web/dist/downloads/AIBJ-WPS-Image-Helper.zip`，由原有资源准备步骤一并复制，不新增发布入口。打包使用当前Windows Node运行环境，包含对应版本许可、安装脚本和明确绑定的网站配置；首次构建须能取得该版本官方许可，后续复用本地许可缓存，缺失或失败应修复后重试，禁止跳过安装包生成。网站地址变化时同步修改 `scripts/wps-image-helper-config.ts`、提升助手版本并重新分发；不能只改网站后继续使用旧绑定。涉及助手的发布后额外核对安装包下载、文件校验值及正式网站浏览器授权；本机模拟验证不能代替另一台电脑现场粘贴验收。

观察 `[publish]` 的阶段开始、完成秒数及总耗时，尤其是 `stage-release.mjs`、候选就绪、切流、旧实例排空和清理。严格数据库核验终端仅输出健康摘要，完整报告默认保留在 `.tmp/publish-db-<id>.json`（显式提供 `VERIFY_DB_REPORT_PATH` 时沿用该路径），不把全量报价逐行 JSON 灌进会话。`cutover committed` 之后发生异常，先依据磁盘状态恢复收尾，禁止为了“重试”重新构建并整套再发。

禁止：

- `-SkipPreflight`、`-SkipBuild`、`-SkipMigration`、`-AllowShortDrainForDrill`（演练专用）
- 生产发布省略 `-ReleaseNotes` / `-ReleaseNotesFile`，或把内部排空细节当成更新内容
- 把 `DrainTimeoutSeconds` 降到 90 以下
- 改 FRP / 停 `AIBJ-Caddy` / `caddy stop`
- 打印 `.env`、`INTERNAL_DRAIN_TOKEN`、樱花令牌、Cookie、`union_id`
- 为了过门禁删除或伪造死信
- `Start-Process -Verb RunAs`、另开管理员 PowerShell 窗口、为读进程命令行而提权

## 5. 发布后验收（必须）

把 `<NEW>` 换成脚本打印的 releaseId。

```powershell
Set-Location C:\Users\28400\Documents\ChatGPT\AIBJ
$new = (Get-Content -Raw deploy\state.json | ConvertFrom-Json).releaseId

$local = Invoke-RestMethod http://127.0.0.1:8780/readyz
$public = Invoke-RestMethod https://mongo.u622068.nyat.app:19092/readyz
if ($local.releaseId -ne $new) { throw "local readyz $($local.releaseId) != $new" }
if ($public.releaseId -ne $new) { throw "public readyz $($public.releaseId) != $new" }

$homepage = Invoke-WebRequest -UseBasicParsing https://mongo.u622068.nyat.app:19092/
if ($homepage.StatusCode -ne 200) { throw "public homepage $($homepage.StatusCode)" }
if ($homepage.Content -match 'react-refresh') { throw 'public homepage still looks like Vite' }

pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Test-AIBJRuntime.ps1 `
  -CaddyExe C:\ProgramData\AIBJ\caddy\caddy.exe `
  -NodeExe "C:\Program Files\nodejs\node.exe" `
  -CaddyServiceName AIBJ-Caddy `
  -WatcherServiceName AIBJ-Watcher `
  -PublicBaseUrl https://mongo.u622068.nyat.app:19092
```

通过标准：

- 本机与公网 `/readyz` 的 `releaseId` 都等于新版本
- 公网首页 200，启动脚本是 `/assets/index-*.js`，**没有** Vite `react-refresh`
- 若本轮改了前端行为：抽一段生产 JS 确认新代码在包里（不要只看 releaseId）
- `Test-AIBJRuntime.ps1` 本地+公网 `/readyz`、`/api/auth/config`、`/` 及首页 JS/CSS 各 10/10
- Watcher：`deploy/state.json.watch.json` 为 `healthy`、连续失败 0、release 与活动状态一致

告诉用户：**公网页要硬刷新**（或清缓存），否则可能仍跑旧 HTML/chunk。

发布脚本应打印 `Notified N/N recipients of release <NEW>`，或在该版本已经发过时打印 `Already notified 1/1 recipients of release <NEW>`。这两句都算通知已经完成，同时要确认卡片正文含 GitHub 提交短 SHA 或提交链接。用户明确要求不发通知并传了 `-SkipNotify` 时，应打印 `Skipped notify of release <NEW>`，这也算通知步骤已结束，禁止再跑 `notify:release`，但必须在会话记录写明例外原因。没有这三句之一、或 `N/N` 不完整时，才按脚本警告里的命令重试 `notify:release`。已经打印过 `Notified`、`Already notified` 或 `Skipped notify` 时，禁止再执行 `notify:release`，包括为了验收或补文案。回执在 `deploy/release-notices/<id>.json`（不入库）。不要为了补通知再发一次公网。

### 严格生产验收（有 Cookie 才跑）

默认**不要**加 `-RequireProductionChecks`（缺 SSE Cookie 会失败）。仅当本机已有未过期 `auth_sessions`、或用户提供了 httpOnly `aibj_session` 时：

```powershell
# Cookie 只进当前进程环境。不要 Write-Output、不要写入仓库/日志。
$env:AIBJ_RUNTIME_CHECK_COOKIE = 'aibj_session=<id>'
pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Test-AIBJRuntime.ps1 `
  -RequireProductionChecks `
  -CaddyExe C:\ProgramData\AIBJ\caddy\caddy.exe `
  -NodeExe "C:\Program Files\nodejs\node.exe" `
  -CaddyServiceName AIBJ-Caddy `
  -WatcherServiceName AIBJ-Watcher `
  -PublicBaseUrl https://mongo.u622068.nyat.app:19092 `
  -SseUrl https://mongo.u622068.nyat.app:19092/api/quotes/events `
  -SseCookieEnvironmentVariable AIBJ_RUNTIME_CHECK_COOKIE
Remove-Item Env:AIBJ_RUNTIME_CHECK_COOKIE
```

不要伪造飞书 OAuth。没有可用会话就跳过严格开关，并在会话记录写明。

## 6. 回滚

目标必须是磁盘上仍在的旧 `releases\<id>`（默认只留最近 3 个）。回滚跳过死信增长门禁，但仍要求该版本的数据库契约向后兼容。

```powershell
Set-Location C:\Users\28400\Documents\ChatGPT\AIBJ
pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Rollback-AIBJ.ps1 `
  -ReleaseDir 'C:\Users\28400\Documents\ChatGPT\AIBJ\releases\<旧releaseId>' `
  -CaddyExe C:\ProgramData\AIBJ\caddy\caddy.exe `
  -NodeExe "C:\Program Files\nodejs\node.exe"
```

回滚后重复第 5 节，确认 `/readyz` 回到旧 `releaseId`。数据库迁移**不能**靠回滚脚本撤销。

## 7. 卡住时

| 现象 | 做什么 | 不要做什么 |
| --- | --- | --- |
| `state.json.transition.json` 存在 | `Recover-AIBJActiveRelease.ps1`（同样传入 `-CaddyExe`/`-NodeExe`），等 Watcher 收敛后再发 | 删事务文件、再跑 Publish |
| 预检：死信/孤立 pending 超过基线 | `npm.cmd run db:audit-dead-letters` 分类。增长来自本轮改动则先修根因；历史 `archive_or_ignore` 经用户确认后用 `npm.cmd run db:archive-dead-letters`（dry-run 再 `--apply --confirm <选中条数>`），然后把基线降到剩余死信数。管理端重试可以，SQL DELETE 不行 | 改基线凑数、静默删 job |
| 预检：API/Worker 身份不匹配 | 未提权 CIM 命令行为空是预期。用 `Get-AibjProcessCommandLine` / 预检脚本（已含 NtQuery）核对入口；入口确实不对才停开发布 | `Start-Process -Verb RunAs`、另开管理员窗口 |
| 目标端口被 `tsx` 占用 | 只停该调试 API，再预检 | 停 live 端口生产 API；不要停 Vite 当「修复」 |
| `Another AIBJ publish is already running` | 等当前发布/Watcher 释放 `Global\AIBJ-Publish` | 换 `Local\` 锁、杀 Watcher |
| 构建/`tsc` 失败 | 修类型或测试，再发 | `-SkipBuild` |
| 破坏性 DDL 被拒 | 独立维护窗口，见第 9 节；先 expand/contract | 发布时开 `AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS` |
| 预检：`missing_migrations` 且迁移是普通 `CREATE INDEX` 或破坏性 DDL | 按第 9 节进入维护窗口，`AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS=1 npm.cmd run db:migrate`，严格核验通过后退出维护再发 | 发布时带该变量、`-SkipPreflight`，或改基线凑数 |
| 掉电/重启后 API 或 Worker 没起来 | 确认 `AIBJ-Caddy`、`AIBJ-Watcher` 为 Automatic + DelayedAutostart 且 Running；Watcher Recover 会起活动 API/Worker。维护窗口期间 Watcher 不会拉起 | 把 API/Worker 注册成 WinSW 服务；强杀 PID |
| 公网仍是旧 UI | 确认 `/readyz` 已是新 ID；让用户硬刷新；抽生产 JS 是否含新代码 | 改 FRP 到 5174 |
| 保存突然503、入口报 no upstreams available | 按请求时间核对 `C:\ProgramData\AIBJ\logs\service\caddy\AIBJ-Caddy.err.log`、同目录上层的 `recovery-api-*.out.log` 和仓库发布日志。旧模板会因主动就绪探测超时摘除唯一后台；新模板直接转交业务和就绪请求，不以额外探测状态拒绝可用业务。后台真不可连接仍失败，就绪仍透传实际503，候选验证、发布验收及守护检测保持。新后台慢就绪记录脱敏连接占用与排队数；独立演练命令见下文 | 只看仓库旧日志、把调高失败次数当作根治、自动重放保存、手改正式Caddyfile或用当前健康倒推历史根因 |
| 发布失败但旧站仍通 | 正常：预检/候选失败应保持旧活动状态 | 为「清理现场」杀旧 API |
| 发布已切流却报旧 Worker PID 身份变化 | 以 `deploy/state.json` 和公网 `/readyz` 为准；脚本先保留并校验旧 Worker 进程句柄，再等待原进程退出，PID 复用不会误判或触碰新进程；日志中的 `[publish] ... finished in ...s` 用于定位真正慢的阶段 | 立刻整套重跑 Publish；不要对复用 PID 写 stop 文件或强杀 |
| 已切流后旧 Worker WaitForExit 报 Windows 拒绝访问 | 2026-10-29 发布/回滚/恢复共用查询权限句柄监控；句柄仍拒绝时用 CIM 的 PID 与创建时间观察原进程，不把查询失败视为退出。stop 文件通过持久化临时文件原子替换，避免与 Worker 读取冲突。旧脚本遇到此故障时，核对磁盘及本机/公网 readyz，按下方 Recover 收敛事务；通知前中断时，仅在确认没有成功/跳过通知输出及回执后补跑一次 notify:release | 重跑整套 Publish、提权等待、强杀进程、手删事务或重复通知 |
| 发布失败且事务留下、代理状态不清 | 恢复脚本。结果不明就保持现场 | 猜应该切到哪一版 |
| 旧 API 已 shutdown、端口无监听，但 PID 仍在 | 跑 `Recover-AIBJActiveRelease.ps1`。恢复器确认 drain 连接被拒且端口不再 Listen 后等待退出；仍不退出则保留该孤儿进程、继续停旧 Worker 并提交事务 | 强制结束该 PID；删事务文件再 Publish |
| 旧 API 仍 Listen、无 Established、`activeRequests>0` 排空永不归零 | 这是计数泄漏（列表 keyset 绑错参数 + `send` 后切流跳过 `onResponse`）。源码必须扫掉已写出响应且套接字已死的请求，使计数归零后 Recover 才能 shutdown。Publish/Recover/Watch/Exit **仍然禁止**强杀仍在 Listen 的 API。2026-09-17 用户明确授权结束 PID 33200 是一次性例外，不得写成常规步骤 | 把强杀写进发布/恢复脚本；删事务再 Publish；杀 Watcher 抢锁 |

健康抖动的独立演练：`node scripts/caddy-health-resilience-drill.mjs --caddy-exe C:\ProgramData\AIBJ\caddy\caddy.exe`。使用随机本机端口、模拟后台、关闭配置持久化且不连接数据库，验证两次真实探测超时后仍可保存、持续就绪失败如实返回503但可用业务继续、后台进程停止实际失败及恢复不重放保存。脚本仅接受带完整占位符的未渲染模板，禁止传正式运行配置；仅停止自身演练进程，不重载正式服务。源码模板改动仍须用户明确要求后走正式发布入口；演练通过不代表正式版本已生效。

恢复入口：

```powershell
pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Recover-AIBJActiveRelease.ps1 `
  -CaddyExe C:\ProgramData\AIBJ\caddy\caddy.exe `
  -NodeExe "C:\Program Files\nodejs\node.exe"
```

补充故障：Watcher 恢复报 AibjQueryOnlyProcess 缺少 IsExited 时，检查常驻进程缓存旧 Add-Type 类的兼容性。WorkerStop 辅助脚本应为旧实例适配 IsExited，保留原查询句柄；运行旧类缓存和真实退出回归后，等待 Watcher 下一轮加载并确认事务消失、healthy 且连续失败归零。若手动 Recover 访问 Global 互斥锁被拒、但 Watcher 已在恢复，应让其完成；不得重启或强杀 Watcher 抢锁、改 Local 锁、提权或跳过原进程身份验证。

## 8. 发完写文档

同一轮写入 `docs/会话与决策记录.md`：

- GitHub 提交短 SHA、目标分支、推送结果；飞书通知内容、回执或失败重试结果
- 状态、新 `releaseId`、活动端口、是否改 FRP（应为否）
- 验证：本机/公网 `/readyz`、首页是否生产包、运行验收是否通过、是否跑了 `-RequireProductionChecks`、飞书发布提醒是否 `Notified N/N`
- 后续动作：用户需硬刷新；下次目标端口（另一侧蓝/绿）

`docs/开发文档.md` 里「当前活动 release / 下次目标端口」若仍写旧值，一并改。

向用户汇报时包含：新 `releaseId`、活动端口、公网 `/readyz` 已对齐、需要硬刷新。不要贴令牌、Cookie、排空密钥。

## 9. 维护窗口（独占 DDL / 排空后处理孤儿）

蓝绿发布**不能**跑独占 `CREATE INDEX`（非 `CONCURRENTLY`）或破坏性 DDL。这类改动必须先进入维护窗口。日常发公网不要走本节。

`Enter-AIBJMaintenance.ps1` 是 SOP 里**唯一**允许 `Stop-Process` 的路径，且只针对排空等待后**不再监听**的孤儿进程，使用 `Stop-Process -InputObject`，禁止 `Stop-Process -Id`。Publish / Rollback / Recover / Watch / Exit **禁止** `Stop-Process`。

### 进入

```powershell
Set-Location C:\Users\28400\Documents\ChatGPT\AIBJ
pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Enter-AIBJMaintenance.ps1 `
  -Reason 'exclusive-ddl'
```

脚本会：

1. 抢 `Global\AIBJ-Publish`
2. 写入 gitignore 的 `deploy/maintenance.json`
3. `Stop-Service AIBJ-Watcher`（避免立即把 API/Worker 拉起来）
4. 对活动 API 调 `/internal/drain` 再 `/internal/shutdown`；Worker 写 stop 文件
5. 排空等待后：API 若仍在 Listen 则拒绝强杀；不再监听才 `Stop-Process -InputObject`。Worker 等待后可同样结束
6. **不停 Caddy**

然后才能：

进入维护后先确认本地数据库仍可连接。若 `127.0.0.1:55432` 不可达，在当前未提权会话执行既有 `pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-local-db.ps1`，连接恢复后再做备份和迁移。保持维护标记及API/Worker排空状态，不为启动数据库提前恢复业务进程；数据库启动失败时先恢复或退出维护，不跳过备份。

```powershell
$env:AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS = '1'
npm.cmd run db:migrate
Remove-Item Env:AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS
npm.cmd run db:verify
```

核验 `missing_migrations=0`，再退出维护。不要把该环境变量留给后续 Publish。

### 退出

```powershell
pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Exit-AIBJMaintenance.ps1 `
  -CaddyExe C:\ProgramData\AIBJ\caddy\caddy.exe `
  -NodeExe "C:\Program Files\nodejs\node.exe"
```

脚本会删除 `maintenance.json`，启动 `AIBJ-Caddy`，跑 `Recover-AIBJActiveRelease.ps1`，再启动 `AIBJ-Watcher`。无 `Stop-Process`。

维护标记还在时：Publish/Rollback 直接失败；Recover 跳过启动 API/Worker；Watcher 写 `maintenance` 且不 Recover；预检 `Test-AIBJDeployment.ps1` 失败。

### 掉电 / 重启自启动

| 进程 | 怎么起来 |
| --- | --- |
| Caddy | WinSW `AIBJ-Caddy`，`delayedAutoStart=true` |
| Watcher | WinSW `AIBJ-Watcher`，依赖 Caddy，`delayedAutoStart=true` |
| API / Worker | **不是** Windows 服务。Watcher 按 `deploy/state.json` 跑 Recover 拉起活动 release |

不要为了自启动把 API/Worker 注册成服务。维护窗口未退出时 Watcher 不会拉起它们。

### 本地开发预览登录自启

公网服务保持上表机制。开发预览另由当前用户登录后的启动文件夹快捷方式 `AIBJ Local Preview.lnk` 启动，不在未登录时运行。

- 安装或更新：在仓库根执行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/windows/Install-AIBJLocalPreviewStartup.ps1`；仓库或 Node 路径变化后重跑同一命令。
- 入口：隐藏窗口调用 `scripts/start-web-on-login.ps1`，再调用原 `scripts/start-web.ps1`；Web 固定 `127.0.0.1:5174`，调试 API 固定 `127.0.0.1:8793`。
- 失败恢复：最多 5 次、间隔 15 秒；包装日志 `.tmp/local-preview-startup.log`，各次进程输出使用 `.tmp/api-dev-<启动标识>.out.log` / `.err.log` 与 `web-dev-<启动标识>`，避免遗留进程占用同名日志使启动失败。启动器已退出则立即报错并给出错误日志路径，不空等就绪超时；已经就绪的服务复用，启动包装脚本通过互斥锁防止并发执行。
- 验收：首页 HTTP 200、`http://127.0.0.1:8793/readyz` 为 ready，`http://127.0.0.1:5174/api/auth/config` 的回调为本地 `5174`。
- 停用：从 Windows 启动文件夹删除 `AIBJ Local Preview.lnk`；不停止当前已运行服务，不影响公网 Caddy/Watcher。
