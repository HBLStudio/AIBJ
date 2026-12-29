# Agent 更新发布 SOP

给 Agent 的操作手册。用户说「发公网 / 发布 / 切流 / 上线」时**先读本文再执行**，不要重新摸项目、不要翻完整开发文档、不要发明另一套发布方式。

协议、排空、Watcher、WinSW 原理见 `deploy/README.md`。本文只写**这次怎么发、发完怎么验、卡住怎么办**。拓扑或命令变了，必须同步改本文。

## 0. 精简发布流程

1. 按本次发布内容及其影响范围选第 2.2 节档位。复用同一源码、环境和有效期内的通过记录，只补运行后有变化或受影响的检查；选择与改动对应的浏览器用例和必要冒烟项。发布不要求完整测试套件，全量回归不作为发布门槛。
2. 确认磁盘上的活动版本、无未完成切流事务、无维护窗口；本次改动对应的检查通过。未运行与改动无关的测试不阻塞发布。受影响检查失败、配置错误、数据库门禁失败或发布预检失败时停止并报告。
3. 只运行一次第 4 节的 `Publish-AIBJ.ps1`。它负责正式配置检查、构建、兼容迁移、严格数据库核验、备份、候选就绪、切流、旧版排空和发布通知。不要另行构建、复制文件、重跑通知或另选发布入口。
4. 运行 `Test-AIBJRuntime.ps1`，确认本机与公网状态为新版本、关键路由及首页资源各 10/10、Watcher 健康。记录提交号、发布版本、验证结果和未完成项，推送已发布提交及收尾记录到 `master`。

用户已明确要求发布时，直接按上述流程推进，不把完整测试套件或无关回归变成等待条件，也不重复阅读项目文档或重跑已通过且未失效的检查。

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
| 磁盘清理 | Publish/Rollback 成功后、Watcher 健康后调用 `Cleanup-AIBJDisk.ps1`，保留最近 3 版和受保护、使用中或无法核实运行文件占用的版本。运行文件无法独占打开时先跳过整版和相应原始日志，不能为腾空间停止进程。7 天外未在用的原始日志先归档、校验再移除；活动日志见第 4.3 节。媒体缓存上限与 `ops.disk.retention` 随新 API/Worker 生效。 |
| 开发目录 | 在本机用 `pwsh -NoProfile -File scripts/windows/Clear-AIBJDevNoise.ps1` 预览，手动确认后加 `-Apply`。Windows 本地工程检查成功后自动执行 `-Apply -Daily`，每 24 小时最多一次。默认仅处理整棵目录均超过 30 天的浏览器测试输出、测速依赖和运行副本、指定安装演练目录。含目录联接、符号链接或近期文件时跳过；不清理数据库、发布核对资料、业务文件、日志归档或整个临时目录。 |

**当前 release / 端口不要用会话记忆。** 每次发布前读 `deploy/state.json` 的 `releaseId`、`apiPort`。目标端口 = `{8791,8792}` 里不是 `apiPort` 的那个。

旧版本清理异常时先核对活动版本、回退版本、切换状态和运行文件占用。2026-12-15 实查有 3 个旧进程无法从普通进程查询中读出启动路径，Windows 文件占用记录仍显示它们各自在使用不同的旧版运行文件。目录还在不代表能回退；`.runtime` 存在但缺少 `manifest.json` 的版本不可直接启动。待占用解除后沿用正常保留规则，不手工结束进程或删除运行清单。

旧服务端口关闭但进程仍在时，按同一进程编号和启动标识核对启动错误日志中的 `stopping`、`stopped` 和 `exit`。守护恢复启动的进程应查看守护服务日志目录下的 `recovery-api-*.err.log.bootstrap`。`stopped` 只说明关闭清理走完；新代码生效后如出现 `exit_pending`，查看剩余运行资源类型和数量，并结合进程、文件占用和事务状态复核，不能据此直接结束进程。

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

1. **更新 GitHub**：已完成公网发布的代码和发布收尾文档，默认直接提交并推送到远端主分支 `origin/master`；仅开发、验证或尚未发布的改动才保留在协作分支。会话记录必须写明提交短 SHA、目标分支和推送结果。`git push` 失败时，不得把本轮更新标记为完成。
2. **发送通知**：向飞书群「报价组流程梳理」发送简明更新通知，至少包含用户可见改动、GitHub 提交短 SHA 或提交链接、验证结果，以及是否已经发布公网。更新内容必须清晰列出，并使用 `1、2、3、4` 的编号逐项说明；有超过四项时继续顺序编号，不得合并成含糊的概括句。通知失败时记录失败原因并重试，直到有明确的成功回执或明确记录为待处理。
3. **区分发布状态**：GitHub 已推送不代表公网已发布。未要求或未完成公网发布的改动，通知中必须明确写「未发布公网」，不得使用「已更新发布」措辞或伪造 `releaseId`；这类通知不得调用 `notify:release`。
4. **公网发布合并通知**：本轮同时完成公网发布时，`Publish-AIBJ.ps1` 发出的版本卡片可作为本轮通知，但 `-ReleaseNotes` 或 `-ReleaseNotesFile` 必须带本轮 GitHub 提交短 SHA 或提交链接。输出 `Notified` 或 `Already notified` 后不得再发送重复通知。
5. **同日热修重发不重复整份说明**：同一自然日内因上一版本缺陷重新发布，且用户可见改动与上一版基本一致时，第二次的 `-ReleaseNotes` 只列本轮修复项，首句写明「补充发布：修复上一版的〈具体问题〉」，不得复制上一版整份更新清单。补充说明仍须带本次 GitHub 提交短 SHA。发布前一并确认该缺陷是否属于首次发布门禁的漏项；属于外部输入限制（如飞书表单字数、卡片字段上限）的，先补校验或测试再发布，避免短时间内连续二次发布。

普通更新复用项目既有通知机器人与固定目标群，发送普通文字并保留提交对应的唯一消息标识和成功回执，不调用版本通知入口或改原版本回执。其他命令行机器人能够读取群名不代表已入群可发送；遇到230002应记录未发送，核对原项目通知身份，不切换成用户身份绕过。重试保留同一幂等标识，有明确成功回执后停止。

只有明确属于隔离演练、回滚或用户明确要求不发通知的操作，才可以按本文对应例外处理；用户明确要求不发通知时，必须在会话记录中写明原因。

## 2.2 发布分级（2026-12-07 精简）

发布验收按**本次发布内容及其影响面**分档。每次只运行对应的工程检查、浏览器用例和必要冒烟项，不要求完整测试套件或无关工作台回归。数据库、权限、金额、同步等改动仍须完成各自直接相关的安全与数据门禁。

| 档位 | 适用改动 | 发布前必须完成 | 不要求 |
| --- | --- | --- | --- |
| 快档（默认） | 页面文案、样式、列顺序、单个按钮、无数据含义的交互修正 | `npm.cmd run check:fast`；本次改动页面的相关浏览器用例；确有必要时运行对应冒烟项 | 完整测试套件；无关页面或工作台的回归；发布前重复构建 |
| 标准档 | 查询、筛选、导出、流程状态、单个业务规则、单个工作台 | `npm.cmd run check:release`；直接受影响的浏览器用例及必要冒烟项 | 完整测试套件；未受影响工作台的用例；发布前重复构建 |
| 高风险档 | 数据库结构或迁移、登录与权限、价格金额、跨系统同步、发布脚本本身 | 本次变更涉及的 API、Web、共享或脚本检查；受影响的浏览器用例；本次风险所需的数据恢复或安全演练 | 与本次变更无关的测试和全量浏览器回归 |

2026-12-17 起，API、Web、共享和脚本测试子进程默认最多并行 2 个测试文件，避免每个工作区各自开 4 个并发时叠加造成 Windows 子进程超时。高风险档可按既有资源条件并行两组检查。开发时运行对应档位，发布前只复核本次改动对应且尚未通过的项目。第 4 节正式入口负责构建，构建后立即检查网页包大小，超限即停在数据库迁移之前。

检查失败后先保留本轮日志与其他组的通过记录，只重跑失败组及其直接受影响的检查；重跑前不得改写源码快照。测试日志已明确显示系统资源超时、子进程超时或并发不稳定时，先修复并行上限或相应测试的等待条件，定向复测后再运行尚未完成的相关检查，不能连续启动与本次发布无关的整套检查。

本机只复用 6 小时内同一源码、同一环境下成功的工程检查分组。记录在 `.tmp/release-checks/passed.json`。源码增删改、依赖锁变化、过期或损坏时重验；验收期间源码变化则整次不通过。检查失败保留同轮其他已通过分组，重跑时检查日志里的「执行」「复用」。手动改过安装依赖、环境有变化或需独立重验时加 `-- --fresh`。持续集成、浏览器验收、构建和正式发布步骤均不读此记录来跳过检查。

发布流程或测试复用机制本身变更时，运行 `node scripts/run-tests.mjs scripts/check-release.test.mjs scripts/release-runtime.test.mjs` 验证失败重试、跨档复用、改动失效及并行复制。用同一源码连续运行两次 `npm.cmd run check:release`，第二次应显示复用 7 组。正式运行文件最多 6 项并行复制、核验，仍按原始顺序登记清单，发生错误须等待在途文件完成再清理。

任何档位都不能省略：生产配置检查、构建、兼容迁移、数据库严格核验、发布前备份、候选版本就绪核验、旧实例排空、回滚能力和发布通知。禁止用 `-SkipPreflight`、`-SkipBuild`、`-SkipMigration` 换速度；未实际跑过的用例不得写成通过。

开发验收时定档，记录提交号、未提交改动范围、已通过项目和日志位置。发布前简要列出档位、与本次发布内容对应的检查、复用结果及缺项。同一源码快照已通过的相关项目只做一次；有改动时只补缺项和受影响范围。失败后只复测失败项、受影响项及尚未执行的相关检查。实际受影响的必需检查失败即报告并停止；未受影响的检查未完成不升级成阻塞。

耗时复核：用检查日志起点、正式入口启动、切换确认、旧版退出及复验完成时间分段。并行用例只计重叠时段一次；切换后的超时另记。可用 `Get-Item` 查看本次原始日志创建及修改时间，交叉核对发布日志的 `[publish]` 分段耗时、切换时间和版本回执。复制过的日志不能仅凭文件时间推断起点。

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

正式工作区同时有其他开发时，可以从已通过验收的独立工作树调用同一个发布入口，显式传入正式 `-ProjectRoot` 和独立 `-SourceRoot`。构建、包体检查、资源和运行依赖从独立工作树取得，正式配置、迁移和服务状态仍使用正式项目根。本轮如涉及迁移，先核对两边迁移内容一致再使用此方式。

成功标志，脚本打印类似：

```text
Published release: C:\Users\28400\Documents\ChatGPT\AIBJ\releases\<yyyyMMdd-HHmmssfff>
Active API: 127.0.0.1:<targetPort> (PID ...)
New Worker PID: ...
```

`-ReleaseNotes`（或 `-ReleaseNotesFile`）必填，写本轮用户可见改动，并带 GitHub 提交短 SHA 或提交链接；更新内容必须按 `1、2、3、4` 清晰逐项列出，有超过四项时继续顺序编号。不要写端口、PID、排空或令牌。含单引号时改用 `-ReleaseNotesFile`。脚本在切流成功后把说明写入 `releases\<id>\RELEASE_NOTES.txt`，再向飞书群「报价组流程梳理」发一张卡片（版本、硬刷新、按编号列出的更新内容、GitHub 提交、打开系统）。不再按角色私聊超级管理员、报价员或老板。发信失败只告警，不回滚已切流；只有输出里没有 `Notified` 也没有 `Already notified` 时，才按打印的 `npm.cmd run notify:release -- ...` 重试。同一 release 已有回执时命令不会再向飞书发卡片；卡片去重只认版本号、不比较正文，换版本号重新发布就会再发一张，所以同日热修必须按 2.1 第 5 条只写修复项并标注「补充发布」，不得整份照抄上一版说明。**仅当用户明确说不要发通知时**才加 `-SkipNotify`；输出 `Skipped notify of release <id>` 后禁止再跑 `notify:release`。隔离演练不发、不要求说明。回滚不发。AIBJ2.0 机器人必须仍在该群。

脚本会：生产配置检查 → 构建 → 向后兼容迁移 → 严格 `db:verify` → 准备版本及网页资源清单 → 封存并校验独立运行依赖和 Node → 在空闲蓝/绿端口起候选 API/Worker → Caddy reload → 连续 3 轮 `/readyz` + `/api/auth/config` + `/` → 提交 `state.json` → 排空旧实例 → 飞书群「报价组流程梳理」提醒。不要手工 `npm run build` 再拷目录，不要改 Caddyfile，不要重启樱花。

资源准备由 `scripts/stage-release.mjs` 执行：后端及本次 Web 构建独立复制；只继承兼容窗口内的历史资源，同卷 NTFS 通过硬链接复用，跨卷或不支持链接时回退复制。覆盖当前文件前先解除目标链接，禁止原地覆盖历史链接而改坏旧 release。删除旧 release 只移除其目录项，不影响新 release 中的资源；不要手工清理历史 chunk。清单与兼容期限见第 4.2 节。

WPS图片助手安装包随 Web 构建自动生成并进入 `web/dist/downloads/AIBJ-WPS-Image-Helper-Setup-<版本>.exe`（压缩包和校验信息同目录、同版本号），由原有资源准备步骤一并复制，不新增发布入口。网页只链接当前版本的安装文件；已运行的 1.2.2 保持可用，低于 1.2.2 才提示更新。打包使用当前Windows Node运行环境，包含对应版本许可、安装脚本和明确绑定的网站配置；首次构建须能取得该版本官方许可，后续复用本地许可缓存，缺失或失败应修复后重试，禁止跳过安装包生成。网站地址变化时同步修改 `scripts/wps-image-helper-config.ts`、提升助手版本并重新分发；不能只改网站后继续使用旧绑定。涉及助手的发布后额外核对安装包下载、文件校验值及正式网站浏览器授权；本机模拟验证不能代替另一台电脑现场粘贴验收。

观察 `[publish]` 的阶段开始、完成秒数及总耗时，尤其是 `stage-release.mjs`、候选就绪、切流、旧实例排空和清理。严格数据库核验终端仅输出健康摘要，完整报告默认保留在 `.tmp/publish-db-<id>.json`（显式提供 `VERIFY_DB_REPORT_PATH` 时沿用该路径），不把全量报价逐行 JSON 灌进会话。`cutover committed` 之后发生异常，先依据磁盘状态恢复收尾，禁止为了“重试”重新构建并整套再发。

禁止：

- `-SkipPreflight`、`-SkipBuild`、`-SkipMigration`、`-AllowShortDrainForDrill`（演练专用）
- 生产发布省略 `-ReleaseNotes` / `-ReleaseNotesFile`，或把内部排空细节当成更新内容
- 把 `DrainTimeoutSeconds` 降到 90 以下
- 改 FRP / 停 `AIBJ-Caddy` / `caddy stop`
- 打印 `.env`、`INTERNAL_DRAIN_TOKEN`、樱花令牌、Cookie、`union_id`
- 为了过门禁删除或伪造死信
- `Start-Process -Verb RunAs`、另开管理员 PowerShell 窗口、为读进程命令行而提权

### 4.1 版本运行依赖封存与现有版本保护

`scripts/release-runtime.mjs` 在候选目录完成独立复制与验证后，发布入口才将候选目录改名为正式版本。每个版本新增 `node_modules`、`.runtime/node.exe`、`.runtime/manifest.json`、运行模板及必要日志辅助。运行包来自锁文件中实际安装的非开发依赖，不安装或联网补包，不使用指向仓库的链接；缺少必须包、已安装版本不符或复制期间来源变化时拒绝发布。可选的其他操作系统二进制未安装时允许缺失。

清单记录 Node 版本、系统、架构、依赖版本、锁文件与复制文件摘要，以及固定的非敏感环境约定；不读取或封存 `.env`，不记录进程环境实际值。业务文件、数据库、密钥仍由原持久目录和受保护配置提供；此清单不能代替数据库、业务文件和配置备份，也不能证明数据库契约可逆。

**升级仓库运行依赖前，先保护活动旧版本。** 以下命令仅增加独立副本与清单，不启动入口、不切流、不停服务、不改状态或原有入口。必须在升级前执行；升级后再运行不能倒推出原来的依赖字节。读取状态只用于选定目录，不要打印整份状态：

```powershell
Set-Location C:\Users\28400\Documents\ChatGPT\AIBJ
$sealState = Get-Content -Raw -LiteralPath 'deploy\state.json' | ConvertFrom-Json
& 'C:\Program Files\nodejs\node.exe' 'scripts\release-runtime.mjs' `
  --project-root 'C:\Users\28400\Documents\ChatGPT\AIBJ' `
  --release-dir $sealState.releaseDir `
  --node-exe 'C:\Program Files\nodejs\node.exe'
if ($LASTEXITCODE -ne 0) { throw '旧版本依赖封存失败，暂停升级运行依赖。' }
```

成功须有 `ok: true`，且从原 API/Worker 入口解析出的全部直接运行依赖均位于该版本 `node_modules`。验证使用 Node 真实解析器，只解析、不导入业务入口。已有清单只验证，不覆盖；发现未知或不完整的封存目录会拒绝合并，保留现场供核对。

Publish／Rollback／Recover 的启动公共辅助 `scripts/windows/AIBJ-ReleaseRuntime.ps1` 会验证封存摘要和真实入口解析，再使用该版本自己的 Node；损坏时明确拒绝仓库依赖回退。没有清单的历史版本仍按原仓库依赖恢复并警告，须先用上述命令封存才能取得独立恢复保障。先前已经运行的进程不因封存而重新加载已加载模块。

可单独重验（只读封存内容，不连接业务库）：

```powershell
& 'C:\Program Files\nodejs\node.exe' 'scripts\release-runtime.mjs' --release-dir $sealState.releaseDir --verify
if ($LASTEXITCODE -ne 0) { throw '旧版本封存校验失败。' }
```

### 4.2 网页资源清单与旧页面兼容窗口

每个新版本在网页公开目录之外保存 `web-resources.json`，区分本次构建与历史构建，记录各文件的路径和摘要。完整构建输出作为保守的引用闭包，包含延迟模块、下级模块、样式、图片和公共下载，不用启动脚本数量代替全部引用。默认保留旧构建退出活动位置后的 **7 天**；已有历史期限不会因后续发布顺延。

首次接入清单时，为无法准确区分来源的旧资源库存提供一次 7 天窗口；后续继续沿用该固定截止时间。仅新候选目录不再带入已过期资源，不就地删除任何旧版本资源。未到期资源缺失、摘要不符、路径越界或同名脚本／样式内容冲突均拒绝新候选。固定名称公共下载允许随当前版本更新。

窗口内已打开的旧页面可继续请求旧延迟资源；超过窗口的旧页面应刷新后使用，窗口不承诺业务接口的无限兼容。回滚切回的是目标旧版本当时的网页目录，不能承诺回滚前较新页面的资源存在，回滚后须按第 5 节刷新验收；不要通过无限继承掩盖这一边界。

独立浏览器演练 `node scripts/release-web-browser-drill.mjs` 使用临时静态目录及随机端口，实际打开旧页面后切换目录，再验证延迟模块、下级模块、样式及图片；同时验证移除临时旧目录不破坏继承资源，以及截止后新目录不再带入旧资源。该演练不接触正式服务或构建目录。

### 4.3 活动 API/Worker 日志与先归档后清理

新启动的 API/Worker 通过 Node 标准库预加载日志辅助，保留真实业务进程 PID 和既有排空协议。Fastify 的请求、完成及错误日志显式使用同一标准输出流，不依赖 Pino 对预加载写入辅助的自动检测，也不使用直接写文件描述符的日志目标。当前第四版辅助的正常输出保存到启动日志目录的 `managed-v4` 子目录；主目录锁或轮转异常时，启动入口把输出切换到同级的 `managed-v4-fallback` 有界备用目录。旧辅助仍使用 `managed` 或 `managed-v3`，各版本不混用锁协议；正常应用日志单段最多 **16 MiB**，主目录和备用目录各自执行活动日志总量最多 **256 MiB**、归档合计最多 **512 MiB** 的约束。达到限制时先生成压缩归档，实际解压并对比原文字节，持久保存摘要与来源清单后才移除原日志；归档失败保留原文并报告失败。

归档位于每个受管目录的 `archive`，保留最多 **30 天**且压缩文件和清单合计最多 **512 MiB**，先到者生效；达到总量上限时可提前淘汰最老的已验证归档。删除归档前再次校验，损坏或孤立归档保留并报错，不能为了凑容量静默删除。按上限保留不等于承诺保留全部历史故障正文，长期取证资料须另外备份。Watcher 定期清理只管理已经存在的 `managed-v4` 和 `managed-v4-fallback`；旧 `managed`、`managed-v3` 的运行辅助版本无法确证时保留并给维护警告，不能用新版清理程序与旧写入者混用协议。

`Cleanup-AIBJDisk.ps1` 对 7 天外且不再使用的旧原始日志改用 `scripts/log-archive.mjs` 归档和校验，不再直接删除。启动预加载之前的异常及直接写操作系统描述符的原生输出仍进入 `.log.bootstrap`，原有常驻进程也保留原输出方式；这部分不会被宣称已具备活动大小轮转。Caddy／Watcher 的 WinSW 包装日志属于服务配置范围，须由服务身份与主机配置维护方另行落实运行中大小轮转，不能把 API/Worker 的上限当成 WinSW 包装日志的上限。

`node --test scripts/log-fastify-process.test.mjs` 在独立子进程加载真实应用，使用随机本机端口实际发送 600 个请求，触发请求日志与现有错误处理；合成正文超过 16 MiB。服务器尚未退出时核对实际轮转、归档摘要、逐条请求与错误完整性、敏感查询脱敏，以及两个 `.bootstrap` 文件均为空。该项只验证隔离进程，不代表原有正式常驻进程已采用新日志入口。

**已经封存的旧版本补日志辅助时，不覆盖原封存。** 2026-11-17 首批依赖封存早于 Windows 日志锁竞争修复；其中旧辅助仍可能出现 `EPERM`。第二版 `managed-v2-windows-sharing` 解决了共享删除等待，但后续确定性三进程复现发现其失效锁回收可能误删后来取得的同名新锁。第三版 `managed-v3-retained-lock-fallback` 取消在线删除他人锁：死亡持有者或空锁有限等待后失败并保留，不能用忽略 `ENOENT` 掩盖互斥失效。第四版 `managed-v4-bounded-fallback` 保留该锁边界，并把运行入口的降级目标固定为有界备用目录。残锁仅在确认全部写入者停止后的受控维护中处理；本轮不提供运行中删锁入口。

第四版受管写入首次失败后，两个输出流在本进程内共同切换到有界备用目录，记录一次 `managed_logging_degraded` 维护提示；备用目录使用相同的单段、活动总量和归档上限。后续不再逐条尝试主目录写入或等待锁，回调和背压由现有输出接口继续处理；首次失败的完整内容会从已报告的写入进度继续保存，若此前已部分写入主目录，两个目标可能存在重复。只有备用目录也不可用时，才把输出转回原始通道，并仅记录一次 `managed_logging_unbounded`；此时不再承诺受管大小和总量上限。原 `.bootstrap` 文件仍只保存启动前和原生描述符输出。应保留日志并定位磁盘、权限或残锁问题，再在维护后通过正常启动恢复主目录；不能在线删除锁后宣称当前进程已经恢复受管记录。

上述锁和归档只协调遵守本版协议的写入者，不防止具有目录修改权限的外部程序删除锁或在校验与删源之间替换同名文件。运行目录须由受信身份维护，外部归档、改名和残锁处理先确认相关写入者全部停止。真实主机目录权限保护尚属第6项未完成工作，不能把隔离并发通过写成已具备抵御任意外部替换的能力；当前服务和目录未因本轮验证变更。

`scripts/release-logging.mjs` 仅追加第四版独立目录和清单，再原子提交 `active.json` 选择；原 `node_modules`、`.runtime`、第二版和第三版目录以及原运行清单保持不变。新清单绑定原清单的 SHA256，辅助固定版本及摘要由发布方源码校验，重复执行只验证并复用，损坏时失败，不自动回退旧辅助。选择变更前的完整内容保留在 `history`。现存第二版和第三版选择仍按各自固定旧摘要可读，并明确返回已知风险；兼容识别不代表旧锁缺陷已修复，也不把旧目录改写成第四版。

以下命令只准备以后启动时使用的辅助，不启动业务入口、不停服务、不切流、不改活动状态；当前进程不会因追加而重新加载。其他已封存保留版本须按核对后的准确目录逐一执行，不能只保护当前活动版本：

```powershell
Set-Location 'C:\Users\28400\Documents\ChatGPT\AIBJ'
$loggingState = Get-Content -Raw -LiteralPath 'deploy\state.json' | ConvertFrom-Json
& 'C:\Program Files\nodejs\node.exe' 'scripts\release-logging.mjs' `
  --install --project-root 'C:\Users\28400\Documents\ChatGPT\AIBJ' `
  --release-dir $loggingState.releaseDir
if ($LASTEXITCODE -ne 0) { throw '日志辅助追加失败，保留原封存并核对现场。' }
& 'C:\Program Files\nodejs\node.exe' 'scripts\release-logging.mjs' --select --release-dir $loggingState.releaseDir
if ($LASTEXITCODE -ne 0) { throw '附加日志辅助选择校验失败。' }
```

Publish／Rollback／Recover 共用的 `AIBJ-ReleaseRuntime.ps1` 先验证原运行封存，再用封存 Node 验证附加选择并使用第四版日志辅助；附加选择存在但损坏时拒绝启动，不静默使用旧辅助。日志目录由实际将加载的辅助字节决定，覆盖新候选直接封存第四版、旧封存、第二版追加和第三版追加。无日志辅助的旧依赖封存或无封存旧版沿用原兼容入口，但新启动必须明确核验当前仓库辅助的固定摘要后才采用第四版目录；不能用这项新启动选择推断已运行旧进程的版本。

确需回退本次辅助选择时，对准确版本执行 `--use-sealed --project-root <仓库绝对路径> --release-dir <版本绝对路径>`；只改变选择并保留附加版本及历史，不改原封存，也不重启现有进程。若原封存含旧辅助，其旧锁风险随之恢复，不能视为修复。代码目录的受保护权限沿用主机部署策略，不允许服务运行身份改写辅助或选择。

第16项的完成范围是新启动 API/Worker 的活动日志与旧日志先归档。第四版 API/Worker 辅助及备用目录已在隔离进程中验证大小分段、总量限制、完整归档、残锁降级、部分写入续接和单次失败诊断。Caddy／Watcher 由 `Prepare-AIBJWinSWServices.ps1` 生成 Node 包装服务，包装器把子进程输出写入受管主目录和有界备用目录，WinSW XML 同时使用 `roll-by-size` 控制包装器自身输出。当前安装中的两个 WinSW XML 仍是旧的 `log mode="roll"`，没有在主机准入通过前替换；因此不能把生成配置或隔离测试写成当前常驻服务已经切换。

真实安装程序的隔离副本及其日志程序集实验确认：旧配置没有建立无损轮转证据；大小与时间轮转越过阈值发生共享冲突；包装日志在并发改名实验中请求50100条，仅留存50015条，缺失85条。391个原片段及完整缺号和摘要可独立重算，证据位于 `output/winsw-logging-verification/original-loss-evidence.json`。这些是旧运行配置的能力限制及不安全方案的证据，不能替代新包装服务的真实主机切换验收。

不得给旧活动包装日志接入外部改名轮转。切换到新包装服务前仍须在具备主机权限的维护环境中完成可信备份、排空、路径保护、服务账户权限、启动写入、故障降级、停止后归档和恢复验收；当前准入未通过时不替换安装中的 XML、不重启服务。专用诊断不安装或变更服务；正常工程检查校验保留证据和真实组件身份，不重复负向压力实验，重新执行负向能力实验须显式选择。未安装对应组件时明确跳过，组件存在但摘要不符时拒绝执行。

### 4.4 连续演练退出门禁

CI 的连续发布与恢复演练统一调用 `scripts/windows/Invoke-AIBJDeploymentDrills.ps1`，每个外部命令后立即检查退出码。首项失败即结束并返回原失败码，恢复演练不会继续；末项失败同样失败。不要恢复成只靠最后一条原生命令退出码的多行 PowerShell 步骤。

最小验证命令：

```powershell
node --test scripts/release-runtime.test.mjs scripts/release-runtime-native.test.mjs scripts/log-rotation.test.mjs scripts/stage-release.test.mjs scripts/deployment-ci.test.mjs
pwsh.exe -NoProfile -File scripts/windows/Invoke-AIBJDeploymentDrills.ps1
if ($LASTEXITCODE -ne 0) { throw '隔离部署或恢复演练失败。' }
```

图片依赖验证仅复制当前已安装组件到临时仓库，实际生成和读取图片后，再损坏、移除临时根依赖验证旧入口；不安装依赖、不运行正式入口。完整 PowerShell 演练的每条命令最多等待 10 分钟以覆盖独立 Node 复制与校验，业务排空和就绪断言保持原有严格条件，仍只使用随机端口、临时状态和模拟业务进程。演练通过不代表已经发布或完成正式恢复。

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

入口 HTML 和单页路由已返回 `no-store, no-cache, must-revalidate`，带哈希资源返回长期不可变缓存。发布后先确认入口响应头已生效；仍停留在旧页面的浏览器可点“刷新最新版本”或使用一次带 `__aibj_refresh` 参数的地址，不再把“清理全部浏览器缓存”作为常规操作要求。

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
| 预检：死信/孤立 pending 超过基线 | `npm.cmd run db:audit-dead-letters` 分类。增长来自本轮改动则先修根因；历史 `archive_or_ignore` 经用户确认后用 `npm.cmd run db:archive-dead-letters`（dry-run 再 `--apply --confirm <选中条数>`）。`resolved_feishu_tasks` 只归档后来完整通讯录同步已覆盖的失败项，并把从未尝试发送且已过日期的生产提醒标成过期；同样先 dry-run 和核对准确条数，再按确认条数 `--apply`。保留原任务与报错，不重试过期提醒、不改基线凑数。管理端重试可以，SQL DELETE 不行 | 改基线凑数、静默删 job |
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
| 持久活动状态已选中事务目标，但后台或同步进程退出、代理502 | 原恢复入口先核对活动状态与事务目标的版本、端口、目录及两项同步控制文件一致，再在原全局锁内恢复缺失的当前进程并持久保存新编号，然后处理代理验证及旧实例排空；仅同步进程缺失时先确认后台就绪。存活的排空目标沿原回退分支续办，不在入口强等就绪。当前进程恢复后，旧排空失败仍保留它们及事务；先确认服务可用，再分别核对守护健康与事务收尾 | 绕过原互斥、选择未提交候选、用旧事务编号覆盖新进程、删事务或重跑Publish |
| 旧 API 已 shutdown、端口无监听，但 PID 仍在 | 跑 `Recover-AIBJActiveRelease.ps1`。恢复器确认 drain 连接被拒且端口不再 Listen 后等待退出；仍不退出则保留该孤儿进程、继续停旧 Worker 并提交事务 | 强制结束该 PID；删事务文件再 Publish |
| 旧 API 仍 Listen、无 Established、`activeRequests>0` 排空永不归零 | 分别核对请求处理、响应阶段与数据库事务；无连接不能单独证明所有工作已结束，也不能沿用旧事故直接认定根因。2026-09-17的已发送响应清扫与2026-11-23复现的图片取消前未进入发送钩子属于不同路径，须分别验证。Publish/Recover/Watch/Exit **仍然禁止**强杀仍在 Listen 的 API，往次一次性结束授权不得作为常规步骤 | 一概归为旧列表错误；把强杀写进发布/恢复脚本；删事务再 Publish；杀 Watcher 抢锁 |

健康抖动的独立演练：`node scripts/caddy-health-resilience-drill.mjs --caddy-exe C:\ProgramData\AIBJ\caddy\caddy.exe`。使用随机本机端口、模拟后台、关闭配置持久化且不连接数据库，验证两次真实探测超时后仍可保存、持续就绪失败如实返回503但可用业务继续、后台进程停止实际失败及恢复不重放保存。脚本仅接受带完整占位符的未渲染模板，禁止传正式运行配置；仅停止自身演练进程，不重载正式服务。源码模板改动仍须用户明确要求后走正式发布入口；演练通过不代表正式版本已生效。

2026-11-23排空专项核查入口（仅隔离诊断，不是发布、恢复或绕过门禁入口）：

```powershell
node scripts/diagnose-image-drain.mjs --release-dir 'releases\<磁盘上核对的版本>'
pwsh.exe -NoProfile -NonInteractive -File scripts/windows/Test-AIBJMutexReopen.ps1
```

前者只导入选定版本的应用与图片辅助，在随机本机端口、合成图片和临时目录中比较正常读取与中途取消，不连接业务数据库；后者只创建随机命名的本机临时锁，临时项目位于当前用户目录的随机子目录，结束后清理，不登记正式项目配置，也不打开、等待或修改正式全局锁。修复前两个活动版本均复现图片处理结束后计数仍1，原锁辅助已有对象重开失败，退出码1是缺陷复现。2026-11-23源码修复后，实际构建程序正常及取消后均0、隔离锁创建及重开通过；旧活动程序仍保留原缺陷，不能以源码诊断通过当作已发布。真实应用组合另验证仍在执行的保存保持计数。跨身份两种创建顺序仍须实际专项，不能以单身份结果替代；不能只加长90秒等待或改正式锁权限凑结果。

现场原新旧进程均不存在时，保留退出原因未知的结论，按原恢复入口核对持久状态和事务后恢复。恢复成功不等于原旧进程正常排空；不得为了让记录看似正常而删事务、强杀或补造排空结论。

恢复入口：

```powershell
pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Recover-AIBJActiveRelease.ps1 `
  -CaddyExe C:\ProgramData\AIBJ\caddy\caddy.exe `
  -NodeExe "C:\Program Files\nodejs\node.exe"
```

补充故障：Watcher 恢复报 AibjQueryOnlyProcess 缺少 IsExited 时，检查常驻进程缓存旧 Add-Type 类的兼容性。WorkerStop 辅助脚本应为旧实例适配 IsExited，保留原查询句柄；运行旧类缓存和真实退出回归后，等待 Watcher 下一轮加载并确认事务消失、healthy 且连续失败归零。若手动 Recover 访问 Global 互斥锁被拒、但 Watcher 已在恢复，应让其完成；不得重启或强杀 Watcher 抢锁、改 Local 锁、提权或跳过原进程身份验证。

2026-11-19故障恢复补充：服务显示Running不代表只有一个守护进程。排查重复或孤立守护时分别核对服务当前进程树、原父进程、准确入口与创建时间，并保留现场；权限拒绝不等于已有安全结束权限。用户本次单独授权的孤立进程清理、管理员确认及旧实例结束属于一次性现场处置，不是常规发布或恢复步骤，不写进Publish／Recover／Watch自动强杀逻辑。活动后台或同步进程最初为何退出，以及排空计数为何不归零，均须独立取证，不因恢复成功倒推唯一原因。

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

附加普通索引可使用首行为 `-- online-indexes` 的迁移，由迁移程序在同一迁移锁内逐条执行 `CREATE INDEX CONCURRENTLY`。全部索引有效后才登记该迁移。重试时复用已成功的索引，并在线重建上次中断留下的无效索引。隔离验收应通过实际迁移入口覆盖首次安装和已有库的续跑。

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

### 9.1 主机权限收紧与独立服务身份（部分实施，迁移入口禁用）

2026-11-17 的主机核对确认：逻辑仓库路径 `C:\Users\28400\Documents\ChatGPT\AIBJ` 指向物理目录 `D:\AIBJ`。逻辑目录的权限不能证明物理根及其源码已经受保护。当前未提权会话修改守护源码访问控制得到 Windows 5 拒绝；`AIBJ-Caddy` 和 `AIBJ-Watcher` 仍为 `LocalSystem`，严格主机策略尚未启用。本节不是普通发布步骤，也不授权提权、借可写服务脚本执行高权限操作或未经排空停止进程。

已生效的范围只有运行配置文件访问权限及私有备份保护。原权限备份另存于 `C:\Users\28400\AIBJ-private-backup-2aa723db901644d69ea65291b1602cac\env-permissions-backup.json`，同目录保存交接凭据；副本与原备份 SHA256 一致。私有目录及其上级路径的权限须一并可信。原 `output` 副本保留取证，但新工具拒绝从可被非受信身份修改的位置恢复。摘要一致不追认旧备份创建时具有独立签名，也不代表曾发现篡改。

`Protect-AIBJHostPermissions.ps1` 默认只读；应用或恢复全量权限前核对完整物理路径、允许范围、备份结构及所有条目，再取得发布维护互斥。必须两个常驻服务完全停止、API／Worker 排空退出且活动接口端口不再监听；第9节的常规进入维护**不会停止 Caddy**，不能据此认为已经满足全量主机维护条件。运行配置单文件例外只能用于明确单文件备份，不能借此恢复其他目录。恢复保留原继承状态，任一失败按整体失败报告，不删除备份。

本机物理项目位于 `D:\AIBJ`，其上级 `D:\` 当前把“经过身份验证的用户”以“修改”权限授予根目录并向下继承。该上级目录承载其他资料和程序，不能直接用全量新 ACL 覆盖。专用 `scripts/windows/Repair-AIBJDriveBoundary.ps1` 默认只读；它只接受与当前 `D:\` 根目录 DACL 完全一致的私有备份，应用时仅把这两条根级“修改”规则降为“读取和执行”，保留其他访问规则，写入后立即重新核对 `D:\AIBJ` 的物理边界。恢复使用同一私有 DACL 备份，备份不匹配或当前令牌不是管理员时均在写入前失败。现场执行示例：

```powershell
& 'C:\Program Files\PowerShell\7\pwsh.exe' -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Repair-AIBJDriveBoundary.ps1 `
  -RootPath 'D:\' -ProjectRoot 'D:\AIBJ' `
  -BackupPath '<私有备份目录>\drive-root-dacl.json' -Apply
```

该命令只处理 D 盘根目录的这两条继承来源；执行后必须重新运行管理员准入入口并逐项读取结果。任何 `Ready=false`、未知项或边界验证失败都保留原服务账户和服务状态，不进入迁移。

受管目录区分代码只读、网页只读、运行数据可写。严格策略启用后，Publish 在候选封存完成、改名和启动之前核对新候选，代码不继承运行身份写权限；控制文件放入该版本 `.control`，允许既有原子写入及重命名。策略缺损、内容不可信或候选权限核对失败时拒绝启动，不静默降级；未启用主机保持原有启动机制。不能通过重写旧版本封存来修正候选权限。

`Switch-AIBJServiceIdentity.ps1` 当前只可做状态读取或在既有维护门禁下恢复可信旧备份。**新的 `-Apply` 在主机发现和任何修改之前即拒绝，且没有跳过开关。** 以下只读命令不会切换账号或重启服务：

```powershell
& 'C:\ProgramData\AIBJ\pwsh\pwsh.exe' -NoProfile -File .\scripts\windows\Switch-AIBJServiceIdentity.ps1
if ($LASTEXITCODE -ne 0) { throw '主机状态读取失败，保留原服务配置。' }
```

新增独立只读盘点入口 `Test-AIBJServiceReadiness.ps1`，安全解析已安装服务配置、静态启动参数、版本封存、数据库启动资料和代理配置，按真实物理路径列出所需权限、策略覆盖及未知项；不执行配置表达式，不读取秘密正文，不启动程序或发送代理控制请求。目录扫描有上限，跳过的联接也计预算；条件分支、未调用函数、动态覆盖、重复关键项及恢复配置无法确认时保留未知。互斥检查只读已存在对象，不创建、不取锁或释放锁。

```powershell
& 'C:\ProgramData\AIBJ\pwsh\pwsh.exe' -NoProfile -File .\scripts\windows\Test-AIBJServiceReadiness.ps1
if ($LASTEXITCODE -ne 0) { throw '主机准入盘点失败。' }
```

命令退出成功只代表盘点完成，须另读 `Ready` 和每项状态。当前31项路径中30项已定位，代理实际存储未知；物理根边界和跨身份协调不通过，策略覆盖、完整权限及目标身份能力均未完成。报告持续返回 `Ready=false`、`ApplyEnabled=false`，不解除原迁移入口禁用。新增25项专项及独立复审通过，也不能把前期31项权限检查与本次盘点结果合并称为真实迁移验收。

解除入口禁用前，须先补齐并独立审查：

1. 发布账号和目标守护身份共享的互斥权限策略，验证任一方先创建都能正确协调，已有对象也要核对，不能放宽到所有用户。
2. 真实 PowerShell、Node、数据库执行程序及依赖目录的读取／执行和防篡改范围。当前 `C:\ProgramData\AIBJ\pwsh` 未纳入完整受管外部目录；只核对一个可执行文件不足以通过。
3. 网页代理实际配置、控制及存储位置。预设数据目录当前不存在，必须先与真实使用位置一致，不能凭普通账号读取控制接口推定目标身份可保存和重载。
4. 真实目标身份下的启动、恢复、互斥两种创建顺序、代理重载，以及应用数据库、附件、临时文件、发布状态、事务文件、控制文件和服务日志的写入与重命名。

2026-11-18 统一互斥入口，2026-11-23补充修复已有对象重开与固定发布身份。发布、恢复、回滚、进入维护、退出维护及主机权限和服务身份维护统一使用 `AIBJ-HostMaintenance.ps1` 管理 `Global\AIBJ-Publish`。先以 `Modify,Synchronize,ReadPermissions` 打开已有对象，不存在才创建；创建竞争后仍按相同有限权限重开。创建时 `SYSTEM` 与 `Administrators` 为完全控制，发布账号与 `AIBJ-Watcher` 为上述三项有限权限；打开后严格检查明确授权及宽泛允许，不重写不合规正式锁。发布账号先创建和守护先创建仍须在维护窗口以真实身份分别验收，源码及单身份重开通过不代替现场专项。

普通发布账号首次使用时在物理项目根原子登记受保护的 `.aibj-publish-identity.json`，版本格式1且必须为实际Windows账号；与 `.aibj-host-permissions.json` 并存时身份必须相同。配置文件和完整父路径在初始化前、读取时均须通过可信检查，拒绝链接与不可信写权限；服务缺少固定身份时明确拒绝，不以当前SYSTEM或服务身份兜底。该配置只用于互斥协调，不代表已经完成主机权限或低权限服务迁移。

2026-11-18 已补齐 Caddy 存储来源。`deploy/caddy/Caddyfile.template` 和 `deploy/caddy/Caddyfile.bootstrap.template` 的全局块现在明确使用 `C:\ProgramData\AIBJ\caddy-data`，并明确管理地址 `127.0.0.1:2019`；准入盘点器能够识别这两项简单 Caddyfile 全局配置。当前安装中的活动 Caddyfile 尚未替换，目录也尚未创建，不能把模板改动写成现场配置已生效。进入维护后必须先创建并按实际服务账户保护该目录，更新或重载活动配置并验证写入，再重新读取准入结果。

上述准备完成后仍须具备 Windows 服务管理权限的维护环境，按受审查的维护方案验证和实施；当前会话不能执行该迁移。主机权限、实际迁移、退出维护、本机／公网就绪及恢复能力分别留证；任何阶段失败须保留原配置与可信备份，不把仅生成低权限账户配置称为已经迁移。常驻服务包装日志的归档范围另见4.3节，不因账户迁移自动闭环。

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
