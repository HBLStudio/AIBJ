# AIBJ 发布基线

严格生产运行验收还要求 `deploy/state.json.watch.json` 存在且状态为 `healthy`、连续失败次数为 0、release ID 与活动状态一致、更新时间不超过 120 秒，并且其 `statePath` 与活动状态一致、记录的 Watcher PID 仍对应运行中的 `Watch-AIBJActiveRelease.ps1`；存在未完成 transition、Watcher 正在恢复、停止或持续失败时，验收直接失败，不会把“进程仍在运行”误报为发布链路健康。

生产公网入口应由樱花 FRP 转发到 Caddy，而不是直接转发到 Vite。Caddy 默认只监听本机 `:8780`，适合由 FRP 在公网侧终止 HTTPS；它读取 `deploy/caddy/Caddyfile`，将静态 Web 文件、`/healthz`、`/readyz` 和 `/api` 请求转发到当前 API 实例。

切流提交门禁：候选 API/Worker 就绪后即写入 transition，发布或回滚脚本必须连续 3 轮从同一代理入口确认目标 release 的 `/readyz`、`/api/auth/config` 与静态首页 `/` 均成功；任一轮业务路径失败都会重置连续计数，超时后保留旧活动状态，不会排空旧实例。若 Caddy validate、reload 或业务检查失败，脚本会在旧代理保持或恢复且已验证后排空候选 API/Worker；API/Worker 任一排空无法确认时保留事务和候选进程，不能直接强制中断可能仍在处理请求或任务的实例。发布后的只读运行验收还会从首页解析同源模块入口、`modulepreload` 和样式表，确认它们连续返回正确的 JavaScript/CSS 内容，防止 SPA fallback 将缺失静态资源伪装为首页 HTTP 200。Caddy 对 `/assets/*` 使用独立静态路由，缺失版本化资源明确返回 404。

中断恢复门禁：若断电发生在 Caddy reload 后、活动状态提交前，恢复器也会对目标 release 执行相同的业务路径检查。目标 `/readyz` 正常但 API 或首页失败时，会恢复已备份的旧 Caddy 配置，并在旧版代理和业务路径均确认后排空并停止目标 API/Worker；`drain`、排空状态读取、零在途确认或 `shutdown` 任一步无法确认且该 API 仍在监听时，恢复器保持事务文件和目标进程并失败，不会退化为强制中断。若 drain HTTP 连接被拒且端口已无 Listen，视为监听已关闭：等待退出窗口后若进程仍在但不监听，保留该孤儿进程、继续停止对应 Worker 并提交事务，仍不得强制结束。正常发布或回滚已接流新版本后也遵循相同规则：先提交活动状态，旧 API 只有确认零在途请求后才 shutdown；失败时保留旧进程、配置备份和事务记录，等待 Watcher 重试。无法确认旧版时同样保留事务文件，不猜测提交结果。

首次发布前准备：

Windows 可使用官方 winget 源安装固定版本 Caddy：

```powershell
winget.exe install --id CaddyServer.Caddy --exact --source winget --accept-source-agreements --accept-package-agreements
```

winget 的 portable 包默认位于当前用户目录；若由 Windows 服务账户运行，应将已校验的 `caddy.exe` 放到机器级固定目录（例如 `C:\ProgramData\AIBJ\caddy\caddy.exe`），并在所有发布、恢复和验收命令中显式传入 `-CaddyExe`，不要依赖服务账户的 PATH。

1. 安装 Caddy，并让其作为 Windows 服务常驻。
2. 在生产 `.env` 设置 `NODE_ENV=production`、固定且非回环的公网地址、数据库和 `INTERNAL_DRAIN_TOKEN`；`PUBLIC_BASE_URL`、`WEB_BASE_URL` 以及显式 `FEISHU_OAUTH_REDIRECT_URI` 不得使用 `localhost`、`127.0.0.1`、`0.0.0.0` 或 `[::1]`。
3. 使用批准的 Windows 服务管理器托管 Caddy 和 `Watch-AIBJActiveRelease.ps1`；Watcher 在开机或异常恢复时调用受保护的恢复入口。不要把 API 或 Worker 另行注册为长期服务，避免绕过发布状态、蓝绿端口和 release 身份校验。
4. FRP 只映射 `127.0.0.1:8780`，不再映射 Vite；若改由 Caddy 管理 TLS，则将脚本的 `SiteAddress` 改为公网域名并单独验收证书和端口。本机 2026-09-10 已将樱花隧道 AIBJ2 从 Vite `5174` 改到 Caddy `8780`，公网 `https://mongo.u622068.nyat.app:19092` 已验收到活动 release。同一天已注册 WinSW `AIBJ-Caddy` / `AIBJ-Watcher`（LocalSystem、延迟自动启动、失败重启、`WaitToKillServiceTimeout=120000`），Watcher 使用 `C:\ProgramData\AIBJ\pwsh\pwsh.exe`，登录计划任务已删除。带服务名和公网基址的运行验收已通过。同日用现有未过期登录会话注入 `AIBJ_RUNTIME_CHECK_COOKIE` 后，`Test-AIBJRuntime.ps1 -RequireProductionChecks` 也通过（公网 SSE 200、`event: ready`）；Cookie 未写入仓库。这只关闭严格运行门禁，不代替专用服务账户、官方 MSI PowerShell 或主机重启恢复演练。

发布或回滚前，先在部署机执行只读前置检查：

生产预检同时校验 `AIBJ_MIGRATION_LOCK_TIMEOUT_MS` 和 `AIBJ_MIGRATION_STATEMENT_TIMEOUT_MS` 的范围；非法值会在任何发布进程启动前失败。

```powershell
pwsh.exe -ExecutionPolicy Bypass -File .\scripts\windows\Test-AIBJDeployment.ps1
```

检查会验证 PowerShell 7、Node/npm、Caddy 配置、生产环境变量、数据库严格同步健康、状态文件、蓝绿端口、活动 API 和 Worker ready 标记，以及当前代理返回的 release ID；失败时不会启动或停止任何进程。若存在 `deploy/state.json.transition.json`，预检会直接失败，必须先运行恢复入口判定并收敛中断事务，避免新的发布或回滚覆盖现场。严格同步健康检查发现孤立 pending、死信或迁移漂移时会阻止发布；本机可用 gitignore 的 `deploy/sync-health-baseline.json` 确认已审计的历史积压上限，只在计数继续增长或出现迁移漂移时失败，不能直接删除历史任务。没有该文件时上限为 0，与 CI 行为一致。首次发布没有 `state.json` 时，目标端口是绿端口 `8792`，必须空闲；蓝端口 `8791` 若仍被当前 Vite/tsx 公网路径占用，预检只警告，不会把该开发 API 当作旧 release 排空。只有首次部署同时没有 `state.json` 和 Caddy 配置时，发布脚本才会传入 `-AllowMissingCaddyConfig -SkipProxyCheck`；若状态缺失但已有 Caddy 配置，预检必须确认代理是明确返回 503 的 bootstrap 入口；若两者都缺失，也会探测代理，只有不可达或返回带有 `no active release` 标识的 503 才允许继续，普通 503 或活动 200 会拒绝。Caddy、代理和数据库同步健康仍必须在正式切流前完成验收。

紧急回滚前使用同一预检但明确指定 `-Operation rollback`。回滚仍检查运行时、状态、Caddy、端口和当前代理版本，但跳过历史同步死信门禁，避免已知历史积压阻断故障恢复；目标 release 必须仍满足向后兼容数据库契约。

在没有 Caddy 的开发机上，可先运行本地协议演练（随机端口、不会访问数据库或修改部署状态）：

```powershell
npm.cmd run drill:deployment
```

演练会验证备用实例切流、旧实例排空、进行中读请求完成、写请求不重放，以及回滚到旧版本。

恢复入口也有独立的本地运行时演练。它创建临时 release 和随机端口，实际调用恢复脚本，验证首次拉起、健康 API/Worker 不会被重启，以及 API 或 Worker 单独缺失时只恢复对应进程：

```powershell
npm.cmd run drill:recovery
```

该演练不读取数据库、不使用正式状态文件，也不替代部署机服务管理器验收。

还可运行 `npm.cmd run drill:deployment:powershell`，在随机临时目录和端口中实际调用发布、二次发布与回滚 PowerShell 脚本，使用假的 Caddy、API、Worker 和代理校验蓝绿切换、release ID、旧实例排空/关闭、Worker 停止，以及候选业务路径失败后恢复旧代理再排空候选。该演练不读取数据库、不使用正式状态文件，也不替代部署机服务管理器验收。

部署机或已下载便携 Caddy 后，可运行真实 Caddy 运行时探针；它会在临时端口启动 Caddy，先执行 `validate`，再验证 `/healthz`、`/readyz`、`/api`、静态首页和 SSE 转发，然后使用 Caddy 管理 API 执行一次真实 `reload`。API 反代配置 `flush_interval -1`，避免 SSE 事件被代理缓冲。演练会在 reload 前后持续请求普通 API，要求观察到蓝、绿 release 且没有连接错误或非 200；静态 Web 根目录也会从蓝版切至继承蓝版资源的绿版，断言旧页面的入口脚本、预加载脚本和样式表仍能读取，同时确认绿版首页对应三类资源可用；还会保留一条蓝后端 SSE 连接，模拟旧实例 drain 主动关闭该连接，验证客户端经 Caddy 自动重连到绿后端；同时确认健康和 API 返回新 release，结束时清理临时进程和目录：

```powershell
npm.cmd run drill:caddy -- --caddy-exe C:\path\to\caddy.exe
```

还可运行完整的运行验收演练。它会在临时目录启动 API、Worker 和真实 Caddy，执行 `Test-AIBJRuntime.ps1` 的全部检查，再清理临时进程和文件；运行验收还会核对 Watcher 服务 XML 中的稳定 Node.js 路径；需要本机提供 Caddy 可执行文件：

```powershell
npm.cmd run drill:runtime:windows -- --caddy-exe C:\path\to\caddy.exe
```

该演练验证验收脚本的通过路径，不接触正式 `deploy/state.json`、数据库或公网服务。

部署完成后执行只读运行验收，确认活动 API/Worker 的进程入口、Caddy 配置与进程、代理 release ID，以及 `/readyz`、`/api/auth/config`、静态首页连续请求均稳定；每轮还会解析首页的同源模块入口、模块预加载和样式表，要求其返回 JavaScript/CSS 内容而非 SPA fallback。传入公网基址时会执行同一套连续检查，覆盖 FRP 转发链路。正式生产验收必须额外传入 `-RequireProductionChecks`，此时公网基址、认证 SSE Cookie 环境变量、Caddy 服务名和 Watcher 服务名任一缺失都会直接失败；提供服务名时还会只读检查两个服务的失败动作包含 `RESTART`，并检查 Windows `WaitToKillServiceTimeout` 不少于 90 秒，避免异常重启或主机停止过早打断排空：

```powershell
# 1. 用浏览器登录公网站点（Cookie 名默认 aibj_session，httpOnly，document.cookie 读不到）。
# 2. 开发者工具 → Application/存储 → Cookies → 复制 aibj_session 的值。
# 3. 只在当前 PowerShell 会话注入完整 Cookie 头，不要写入文件：
$env:AIBJ_RUNTIME_CHECK_COOKIE = 'aibj_session=<从浏览器复制的值>'
npm.cmd run check:runtime:windows -- -RequireProductionChecks -CaddyExe C:\ProgramData\AIBJ\caddy\caddy.exe -NodeExe "C:\Program Files\nodejs\node.exe" -CaddyServiceName AIBJ-Caddy -WatcherServiceName AIBJ-Watcher -PublicBaseUrl https://mongo.u622068.nyat.app:19092 -SseUrl https://mongo.u622068.nyat.app:19092/api/quotes/events -SseCookieEnvironmentVariable AIBJ_RUNTIME_CHECK_COOKIE
Remove-Item Env:AIBJ_RUNTIME_CHECK_COOKIE
```

其他机器把 `-CaddyExe`、`-PublicBaseUrl` 和 `-SseUrl` 换成该机路径与公网地址。`AIBJ_RUNTIME_CHECK_COOKIE` 必须是完整 Cookie 头（`aibj_session=<值>`），不要只放裸 session id。不要把 Cookie 写入脚本、状态文件或日志，不要为验收伪造飞书登录。本机 2026-09-10 已按此开关通过严格运行验收。

该验收脚本只读，不会启动、停止、切流或修改状态；缺少 `state.json`、Caddy 进程、活动 release 身份不匹配、代理返回旧版本或连续请求出现非 200 时返回失败。

首次发布前，先建立 Caddy 的空发布配置，再由服务管理器启动 Caddy。该配置只返回 503，不会把请求误导到 Vite 或未知 API：

```powershell
pwsh.exe -ExecutionPolicy Bypass -File .\scripts\windows\Initialize-AIBJCaddy.ps1
```

服务管理器需要以能够读取项目目录、`.env`、`releases` 和 `logs` 的专用账户运行以下两个常驻命令，并为两个服务启用开机启动、失败自动重启和 stdout/stderr 日志；同时将 Windows `WaitToKillServiceTimeout` 配置为至少 90 秒。Watcher 注册命令必须显式传入 `-DrainTimeoutSeconds`，且不少于 90 秒。先启动 Caddy，再启动 Watcher：

```powershell
caddy.exe run --config .\deploy\caddy\Caddyfile --adapter caddyfile
pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Watch-AIBJActiveRelease.ps1
```

服务管理器的服务账户 PATH 可能不同于交互式 PowerShell；生产注册时应传入 Caddy、稳定 Node.js 和稳定 PowerShell 7 的绝对路径，例如 `pwsh.exe -File .\scripts\windows\Register-AIBJServices.ps1 -CaddyExe C:\tools\caddy\caddy.exe -NodeExe "C:\Program Files\nodejs\node.exe" -PowerShellExe "C:\Program Files\PowerShell\7\pwsh.exe"`。若发布使用了非默认 `CaddyConfigPath`、`SiteAddress` 或排空窗口，注册时也必须传入相同值，例如 `-CaddyConfigPath C:\aibj\Caddyfile -SiteAddress quote.example.com -DrainTimeoutSeconds 90`。脚本会解析并打印这些路径、配置路径、站点地址和排空窗口，将它们传给 Watcher，并为可执行文件、配置文件和 Watcher 脚本加引号；找不到时只给出警告，不能把裸 `caddy.exe` 当作服务配置的最终值，也不会接受 Codex 临时运行时的 Node 或 PowerShell 路径。部署预检和正式发布还要求 `npm.cmd` 位于所选 `NodeExe` 的同一安装目录，避免构建/迁移运行时与候选进程不一致。`Register-AIBJServices.ps1` 可输出本机解析到的命令路径供人工核对。服务管理器必须让 Caddy 先于 Watcher 启动，并配置 Watcher 依赖 Caddy；运行时验收在同时传入 `-CaddyServiceName` 和 `-WatcherServiceName` 时会读取 Windows 服务依赖关系、失败自动重启动作和系统停止等待时间，未配置依赖、自动重启或足够停止窗口直接失败。两个服务都启用失败自动重启、stdout/stderr 日志保留，优雅停止超时至少 90 秒。不要把 API/Worker 另注册成常驻服务，否则会绕过 release PID 和事务协议。Watcher 每 15 秒调用一次恢复入口；发布、回滚持有同一互斥锁时它会记录一次失败并在下轮重试，不会抢占切流。首次发布前既无 `deploy/state.json` 也无事务日志时只记录等待信息；如果首次切流已完成但状态文件尚未提交，Watcher 会优先处理 `state.json.transition.json`，不会把该现场误判为尚未发布。

注册脚本的 Watcher 命令默认包含 `-LogDirectory C:\ProgramData\AIBJ\logs\service`；若使用自定义日志目录，必须同时传入 `-LogDirectory`，确保恢复器与 WinSW 使用同一路径。

发布：

发布脚本会在生产配置、构建、迁移和严格数据库健康检查全部通过后才创建版本目录；早期失败不会留下无产物 release。

候选 API 或 Worker 若在就绪检查期间提前退出，发布、回滚和 Watcher 恢复会立即失败并保留候选现场；新启动进程的最近 20 行 stderr 会附加到错误信息，不会让旧版本无必要地等待完整就绪超时。已存在的状态进程仍按入口身份校验，不会接管未知 PID。

就绪等待使用已启动进程对象的 `HasExited` 状态，不会在等待期间仅凭数字 PID 重新绑定进程，降低 Windows PID 快速复用造成误判的风险。

版本产物先写入 `releases/.<releaseId>.staging`，复制并校验 API/Worker 入口文件后才同盘改名为正式 release；复制中断或校验失败只留下可清理的 staging 目录，不会把半成品目录暴露给 Caddy 或恢复器。

状态、事务、候选 Caddy 配置、Watcher 状态和 Worker 排空控制文件在临时文件写完后会调用 `Flush(true)` 再改名，WinSW bundle 的 XML 也遵循同一约束，降低主机掉电时读取到半截 JSON/配置或丢失停止信号的风险；恢复流程仍会对 release、代理版本和业务路径做完整校验。

服务注册补充：`Register-AIBJServices.ps1` 会先将 `ProjectRoot` 解析为绝对路径，再生成 API、Worker、Caddy 和 Watcher 命令，避免服务账户从不同工作目录启动时引用相对路径。

本机使用 WinSW 2.12 稳定版时，先生成与 wrapper 同名的配置包；WinSW v2 要求 `AIBJ-Caddy.exe` 与 `AIBJ-Caddy.xml`、`AIBJ-Watcher.exe` 与 `AIBJ-Watcher.xml` 并排放置。生成脚本只写入指定目录，不安装或启动服务，默认拒绝覆盖已有 bundle：

```powershell
pwsh.exe -ExecutionPolicy Bypass -File .\scripts\windows\Prepare-AIBJWinSWServices.ps1 `
  -ProjectRoot C:\aibj `
  -CaddyExe C:\ProgramData\AIBJ\caddy\caddy.exe `
  -NodeExe "C:\Program Files\nodejs\node.exe" `
  -PowerShellExe "C:\Program Files\PowerShell\7\pwsh.exe" `
  -WinSwExe C:\ProgramData\AIBJ\winsw\winsw.exe `
  -OutputDirectory C:\ProgramData\AIBJ\services `
  -LogDirectory C:\ProgramData\AIBJ\logs\service `
  -SiteAddress :8780 `
  -DrainTimeoutSeconds 90
```

`PowerShellExe` 必须指向部署机稳定的 PowerShell 7 安装路径，`NodeExe` 必须指向同一部署机稳定的 Node.js 安装路径；生成器会拒绝两者的 `.cache`、`.codex`、WindowsApps 或 Codex 临时运行时路径，避免服务重启后找不到 Watcher 或候选进程。确认服务账户、日志权限和配置内容后，再分别执行生成目录中的 `AIBJ-Caddy.exe install`、`AIBJ-Watcher.exe install`，并先启动 Caddy 再启动 Watcher。不要对运行中的服务使用 `-Force`；生成器会把 Watcher 的 Caddy 依赖、失败自动重启和至少 120 秒停止超时写入 XML。

`LogDirectory` 默认位于 `C:\ProgramData\AIBJ\logs\service`，与版本化项目目录和 `releases` 隔离。服务账户必须能够在该目录创建和滚动 WinSW、Watcher 恢复日志；Watcher 会把该目录传给恢复器。发布/回滚人工账户仍需能够在项目根目录 `logs` 创建日志，而服务账户对项目代码、`.env`、Caddyfile、Watcher 脚本及 `releases` 其余内容保持只读。不要把服务账户密码或 `INTERNAL_DRAIN_TOKEN` 写入 WinSW XML、SCM 命令行或日志。若部署机有统一日志目录，可显式传入 `-LogDirectory`，但仍必须位于 `releases` 之外并在安装前验证 ACL。

WinSW 的 `install` 会访问 Windows SCM，必须从管理员 PowerShell 执行；非提升会话可能停在隐藏的 UAC 请求而不创建服务。安装命令返回后先用 `Get-Service AIBJ-Caddy,AIBJ-Watcher` 和 `sc.exe qc` 验证服务、依赖和启动命令，再执行 `start`。

WinSW 的 SCM `PathName` 只包含 wrapper 可执行文件；`Test-AIBJRuntime.ps1` 会从该 wrapper 同目录读取同名 XML，继续核对真实的 Caddyfile、Watcher 脚本、Caddy 路径和站点参数。因此不要把 XML 移出 bundle，也不要重命名 wrapper 而不同时重命名 XML。

若 `db:verify` 报告孤儿 pending 报价，先运行只读诊断：

```powershell
npm.cmd run db:reconcile-orphaned-pending-quote -- --quote-id <quote-uuid>
```

仅在确认报价仍待同步、没有创建队列且外部记录不存在时，才使用输出中的同 ID `--apply --confirm`；该操作只补建本地创建队列并写审计日志。待 Worker 创建外部记录后，再按死信审计结果处理保存记录，不要直接删除历史任务。

也可以使用仓库安装器，它会先拒绝非管理员会话，校验四个 bundle 文件和 Watcher 依赖，并对本次部分安装执行回滚；默认只安装不启动，只有显式 `-StartServices` 才按 Caddy→Watcher 启动：

```powershell
pwsh.exe -ExecutionPolicy Bypass -File .\scripts\windows\Install-AIBJWinSWServices.ps1 `
  -BundleDirectory C:\ProgramData\AIBJ\services
```

```powershell
pwsh.exe -ExecutionPolicy Bypass -File .\scripts\windows\Publish-AIBJ.ps1 `
  -ReleaseNotes '本版用户可见改动的简明摘要'
```

正式发布入口默认会先调用只读 `Test-AIBJDeployment.ps1 -Operation publish`；预检失败时不会创建新 release、启动候选进程或切换 Caddy。只有首次发布同时缺少 `state.json` 和 Caddy 配置时才会自动放行该配置缺失例外；已有活动状态但 Caddy 配置缺失必须先修复。`-SkipPreflight` 仅供不含数据库和正式代理的隔离演练，生产发布和回滚不得使用。生产发布必须传入 `-ReleaseNotes` 或 `-ReleaseNotesFile`；切流成功后向飞书群「报价组流程梳理」发一张更新卡片，失败只告警不回滚。同一 release 的再次 `notify:release` 看到本地回执后不再发信。

已有数据库上，迁移脚本会拒绝删列、删表、删索引、重命名列、改列类型或改为非空等破坏性 DDL，防止旧 API 仍在线时被不兼容结构打断；蓝绿发布会强制关闭 `AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS`。这类迁移必须单独安排维护窗口，人工设置该变量执行并先确认旧版本已停止或代码已完成 expand/contract 过渡；空库首次初始化不受该历史基线限制。

脚本会构建、迁移并执行严格数据库同步健康检查；通过后才复制版本化产物、启动备用 API 和 Worker、检查后端 `/readyz` 与 Worker ready 文件。迁移默认将数据库锁等待限制为 5 秒，锁被长事务占用时在切流前失败，不让发布流程无限等待；部署机可通过 `AIBJ_MIGRATION_LOCK_TIMEOUT_MS` 调整为 1000 到 60000 毫秒，但不能关闭该门禁。Worker 只有完成数据库 `SELECT 1` 后才写入匹配自身 PID 的 ready 标记，确认实际具备接管能力后才 reload Caddy。每个实例都会带有 release ID，代理探活必须连续 3 次返回本次 release 的 ID 后才确认切流，避免 reload 后瞬态成功立即停止旧实例。默认 `ProxyHealthUrl` 是 `http://127.0.0.1:8780/readyz`；如果 `SiteAddress` 使用域名或 FRP 需要特定 Host，应显式传入部署机可达且能命中 Caddy 站点的探活 URL。旧 API 先调用 drain，并明确确认 `activeRequests=0` 后才请求 shutdown；API 自身收到 `SIGINT/SIGTERM` 也会先排空并等待在途请求归零，再关闭监听器、事件监听和数据库连接。排空状态不可读取、排空超时、shutdown 失败或进程未在优雅退出窗口内结束时保留事务和进程，禁止以强制结束替代排空。停止过程中会在等待期间持续核对 Node 入口文件，发现 Windows PID 已复用则放弃该 PID，避免误停无关进程。旧 SSE 会在排空时主动断开并由前端重连；连接恢复后会主动刷新报价列表，补齐断开窗口内可能错过的更新。所有方法遇到 API 在业务处理器之前返回的 `503 server_draining` 会依据 `Retry-After` 短暂重试，最多两次；切流传输层连接失败只对安全读请求重试，写请求的传输错误、超时、取消和其他未知错误均不自动重放。每个 release 的 `web` 目录会继承旧 release 资源并覆盖当前构建产物，Caddy 只切换 release 根目录，避免旧页面切流后按需加载资源 404；运行验收会对首页实际声明的同源模块资源连续验证 200 与 JavaScript MIME，避免 SPA fallback 掩盖资源缺失。新 Worker 带有 release 独立的停止控制文件，文件只对匹配的旧进程 PID 生效；旧 Worker 在领取前和领取后都检查停止文件，若领取后才收到停止请求，会在执行任务前归还租约、恢复可立即领取状态并撤销该次尝试计数，然后退出轮询。已开始执行的任务超出排空窗口时保留 Worker 和事务，等待 Watcher 重试，禁止强制结束；外部副作用必须依赖幂等键。切流和旧实例处理成功后，脚本调用 `Cleanup-AIBJDisk.ps1` 默认保留最近 3 个 release，并删除 7 天前且不属于保留/占用 release 的 API/Worker 日志；可用 `-KeepReleases 2..30` 调整。清理只匹配脚本生成的 release 名称，保护当前/上一 release、仍被 Node 进程引用的目录和无法确认身份的现场，清理失败仅告警，不影响已完成切流。Watcher 在恢复健康后每 15 分钟也会调用同一脚本，收缩已退出进程留下的旧 release。

代理 reload 前会在 `deploy/state.json.transition.json` 写入目标状态、旧状态和 Caddy 备份路径；代理探活确认目标 release 后才原子提交 `state.json`，且只有旧 API 明确排空并 shutdown、旧 Worker 已停止后才删除事务记录。若 reload 后的目标业务校验失败，发布和回滚先恢复并验证旧代理和业务路径，再排空/停止候选 API/Worker；任一步骤不能确认时保留事务和候选进程。主机在 reload 与提交之间掉电时，Watcher 调用恢复器：若 `/readyz` 明确返回目标 release，则补交目标状态并排空/停止仍存活的旧 API/Worker；若仍返回旧 release，则先恢复旧 Caddy 配置并验证旧版代理和业务路径，再按入口身份排空/停止目标 API/Worker 并清理事务。三种排空路径均要求仍存活 API 可使用 `INTERNAL_DRAIN_TOKEN` 接收 drain/shutdown；缺失令牌时保留事务，避免强制中断。旧实例清理失败、Caddy reload 或旧配置恢复失败时不会擅自删除事务日志，便于下一轮恢复重试。探活无法确认版本时保持现场等待重试，不猜测切换结果。发布和回滚都使用同一事务协议。

脚本使用 PowerShell 7 的 `Start-Process -Environment` 参数。若生产服务管理器不支持该参数，应由服务管理器为两个实例分别配置 `API_PORT`，不要把两个实例都绑定到 `.env` 中的同一端口。

主机重启或已发布 API/Worker 意外退出后，可由已批准的服务管理器或启动任务调用：

```powershell
pwsh.exe -ExecutionPolicy Bypass -File .\scripts\windows\Recover-AIBJActiveRelease.ps1
```

该脚本先处理 `state.json.transition.json` 中断事务，再读取当前 `deploy/state.json` 指向的 release；只有状态 PID 已不存在时才启动对应 API/Worker。事务恢复会校验 release、端口、Caddy 配置路径、代理 `/readyz` release ID 和目标进程入口，结果不明确时不改状态。普通恢复还会校验 release、端口、进程入口、API `readyz` release ID 和 Worker ready 标记；缺失进程启动后立即原子写回 PID，后续就绪、Caddy 或代理校验失败时保留该活动进程和状态，供下一轮 Watcher 接管，绝不因异常 trap 强制终止。随后比对 Caddy 配置的 Web 根目录、API 端口以及代理的 release ID、API 路由和首页是否与活动状态一致。已发布状态保存 `siteAddress`，配置漂移时恢复器会用该值重新渲染 Caddy，避免 Watcher 的默认地址覆盖自定义域名；旧状态文件没有该字段时才使用恢复命令传入的 `-SiteAddress`。若配置或运行时路由漂移，恢复器会以已提交状态重新校验/安装配置或 reload 当前配置；失败时恢复旧配置，且不会停止健康的活动 API/Worker。中断事务清理旧 API/Worker 使用与正常发布相同的 `-DrainTimeoutSeconds`，默认 90 秒；生产脚本拒绝低于 90 秒的窗口，只有隔离演练显式传入 `-AllowShortDrainForDrill` 才可缩短；发布/回滚仍需 `-SkipPreflight`，Watcher 仍需 `-Once`，恢复脚本仍执行代理校验。端口或 PID 身份冲突时失败，不会终止或接管未知进程。`-SkipProxyCheck` 仅限不含 Caddy 的隔离进程演练，常驻 Watcher 不使用该参数；此恢复能力不替代发布前置检查或真实公网验收。

回滚会按目标 release 启动缺失的 API/Worker，要求后端和代理 `ProxyHealthUrl` 返回目标 release ID 后才切流，再排空当前版本；数据库迁移不能依赖镜像回滚，必须遵循向后兼容迁移策略。

旧 release 清理前会扫描 Node 进程入口；仍被孤儿 API/Worker 引用的目录会跳过，避免删除正在运行的代码。清理仅匹配脚本生成的 release 名称，失败只告警，不影响已完成切流。清理脚本本身禁止 `Stop-Process`。

切流前置门禁：发布、回滚和中断恢复在每轮目标 release 探活时读取首页，逐项确认 module、modulepreload 和 stylesheet 启动资源同源、返回 200 且 MIME 正确；启动资源未稳定前不提交活动状态、不排空旧实例。

迁移并发门禁：迁移执行器在读取 `schema_migrations` 前取得固定 PostgreSQL advisory lock，并复用 `AIBJ_MIGRATION_LOCK_TIMEOUT_MS` 等待锁；并发迁移或长事务超过窗口会在切流前失败，锁在成功和异常路径都会释放。单条迁移语句默认有 120 秒 `statement_timeout`，超时会回滚并阻止切流；部署机可用 `AIBJ_MIGRATION_STATEMENT_TIMEOUT_MS` 在 1000 到 600000 毫秒内调整，但不能关闭。
# Watcher 状态与故障定位

Watcher 每轮会原子更新 `deploy/state.json.watch.json`，状态可能为 `recovering`、`healthy`、`waiting_for_first_publish` 或 `recovery_failed`，并包含连续失败次数、最近时间、Watcher PID 和截断后的错误信息。只有代理不可达且磁盘上也没有 Caddy 配置，才允许在缺少 `state.json` 时保持 `waiting_for_first_publish`；若代理仍提供活动版本、返回非 bootstrap 响应或配置存在但不可达，均标记为 `recovery_failed`，避免把生产状态损坏误报成首次部署。该文件不包含内部令牌，也不替代 `state.json` 或事务文件；服务管理器/监控只读它来判断恢复是否持续收敛。

Worker 的 `worker.ready` 文件由进程每 15 秒通过临时文件原子替换刷新一次；严格运行验收要求其内容仍为 Worker PID 且文件更新时间不超过 45 秒，避免把事件循环卡死但进程尚存的 Worker 误报为健康，也避免验收在刷新瞬间读到半截文件。
稳定运行时说明：服务包生成器还会拒绝 `C:\Program Files\WindowsApps\Microsoft.PowerShell_<version>` 以及临时 Node 路径；生产请使用 MSI 安装的固定路径，例如 `C:\Program Files\PowerShell\7\pwsh.exe` 和 `C:\Program Files\nodejs\node.exe`。
