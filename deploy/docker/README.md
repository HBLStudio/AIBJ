# Docker 部署、隔离验证与正式运行

## 当前状态（2026-11-19）

Docker 已完成正式单机接管。正式 Compose 项目为 `aibj-docker-prod`，release 为 `docker-prod-20261119-000744`，Web 绑定本机 `127.0.0.1:8780`，原公网入口继续通过既有 FRP 访问；本次没有修改 FRP，也没有把结果写成双机高可用或零丢失容灾。

正式数据库和业务文件已从最终停写快照恢复。快照目录为 `C:\Users\28400\AIBJ-private-docker-migration-20261118\final-snapshot-20261118-233827`；数据库恢复后公共表88张、`schema_migrations` 132条、报价记录8993条，数据库约1494MB。业务卷与快照逐路径、逐文件大小核对为30,105个文件、总大小12,197,188,378字节，缺失0、额外0、大小不一致0。

正式容器状态为 PostgreSQL、API、Worker、Web healthy，迁移容器退出码为0，Worker ready值为8。本机 `http://127.0.0.1:8780/readyz` 和公网 `https://mongo.u622068.nyat.app:19092/readyz` 均HTTP 200并返回 `status=ready` 与上述 release；本机和公网首页均HTTP 200，首页引用的17个JS/CSS资源全部HTTP 200。

Windows 正式服务 `AIBJ-Caddy`、`AIBJ-Watcher`、API和Worker保持停止，`D:\AIBJ\deploy\maintenance.json` 保留，原因是 `docker-production-migration`。不要运行 `Exit-AIBJMaintenance.ps1`，否则会尝试重新启动 Windows 服务并与 Docker 的8780冲突。

隔离项目 `aibj-docker-local` 仍保留，入口为 `http://127.0.0.1:18780`，继续用于本机验证。正式切换、回滚或停机维护都必须按停写、快照、迁移、核对、切流和回滚验收流程执行。

首次记录（2026-11-06）：Docker CLI/Compose 已安装，配置静态校验通过；Docker Desktop/Engine 因 Windows 前置条件缺失而未安装成功，尚未构建镜像或启动容器。

本配置同时记录隔离验证和正式单机运行方式。双机迁移与容灾按 [Docker 迁移与局域网双机容灾方案](../../docs/Docker迁移与局域网双机容灾方案-20261106.md) 另行实施；公网更新仍以 [更新发布 SOP](../../docs/更新发布SOP.md) 为准。

## 1. 本机安装状态

| 组件 | 状态与位置 |
| --- | --- |
| Docker CLI 29.9.3 | 已安装：`D:\Apps\DockerCli\docker.exe`；已加入当前用户 PATH，新终端生效 |
| Docker Compose v5.7.0 | 已安装：`C:\Users\28400\.docker\cli-plugins\docker-compose.exe` |
| Docker Desktop 4.98.0 | 官方安装包已下载并校验：`D:\AIBJ\.tmp\docker-install\Docker-Desktop-4.98.0-Installer.exe`；用户安装退出码 1 |
| Docker Engine | 2026-11-18 已确认可用；Linux Engine 版本 `29.9.2` |
| Windows 前置条件 | BIOS 虚拟化已启用；`VirtualMachinePlatform` 未启用，WSL 未安装 |

安装日志：`C:\Users\28400\AppData\Local\Docker\install-log.txt`。日志明确说明用户安装无法启用 `VirtualMachinePlatform`，需要管理员先完成 Windows 功能启用。

安装包 SHA-256：`cd6273d9eaa4f07fa7593fc6813d37e1004381cebc3f26047a2554fa5db24388`，与下载时 winget 官方清单一致，Authenticode 为有效的 Docker Inc 签名。独立 Compose 下载的 SHA-256 与 Docker 官方 release asset digest 一致。CLI、Compose 的版本命令已实际通过，这不代表 Engine 已运行。

## 2. 夜间系统前置步骤

此电脑承载线上服务，启用系统功能和重启会影响用户使用。该步骤安排在已确认的夜间维护窗口；当前未执行、未设置自动执行任务。

1. 先核验数据库和业务文件的可恢复备份，按现行 SOP 第 9 节进入维护、等待 API/Worker 排空；记录磁盘 `deploy/state.json`。未排空时不强杀进程、不重启。
2. 由管理员在维护窗口启用 WSL。以下命令仅供该窗口内人工操作，会安装 WSL 并启用所需功能：

   ```powershell
   wsl --install --no-distribution
   ```

3. 按 Windows 提示在维护状态下正常重启；完成重启后先按 SOP 退出维护并验收原线上 `/readyz`、Worker 和公网访问。不能只看到 Windows 登录界面就认为线上服务已恢复。
4. 验证 `wsl --version`、`wsl --status`，再在普通 PowerShell 重试已下载的用户安装包：

   ```powershell
   $installer = 'D:\AIBJ\.tmp\docker-install\Docker-Desktop-4.98.0-Installer.exe'
   $installProcess = Start-Process -FilePath $installer -ArgumentList @(
     'install', '--user', '--quiet', '--accept-license',
     '--backend=wsl-2', '--no-windows-containers',
     '--installation-dir=D:\Apps\DockerDesktop',
     '--wsl-default-data-root=D:\Docker\wsl'
   ) -WindowStyle Hidden -PassThru -Wait
   if ($installProcess.ExitCode -ne 0) { throw 'Docker Desktop install failed; inspect install-log.txt' }
   ```

5. 启动 Docker Desktop，确认使用 Linux containers。首次下载/构建也放在低峰，先限制 WSL 的 CPU/内存占用并核验线上响应。磁盘数据放在 D 盘；安装前核查时 C 盘仅约 14 GiB 可用。
6. 用下方命令确认 Engine 可用且 `OSType` 为 `linux`，并确认 Buildx 插件可用。若仍失败，保留日志并停止后续启动步骤。

   ```powershell
   $dockerExe = 'D:\Apps\DockerCli\docker.exe'
   & $dockerExe context show
   & $dockerExe info --format '{{.OSType}} {{.ServerVersion}}'
   & $dockerExe buildx version
   ```

检查当前 context 确实指向本机 Docker Desktop；不能在已有远程生产 context 上运行本说明的部署命令。Desktop 仅用于本阶段本机验证，正式双机方案仍需独立 Linux 服务、自启动、存储同步与隔离机制。

## 3. 配置与首次启动

以下命令在普通 PowerShell、仓库根目录执行。根 `.env` 是现有系统配置，本部署只读取 `deploy/docker/.env`。

```powershell
Set-Location D:\AIBJ
$dockerExe = 'D:\Apps\DockerCli\docker.exe'
$composeArgs = @('compose', '--env-file', 'deploy/docker/.env', '-f', 'deploy/docker/compose.yaml')

node scripts/docker/init-env.mjs
if ($LASTEXITCODE -ne 0) { throw 'Environment initialization failed' }
& $dockerExe @composeArgs config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Compose configuration failed' }

& $dockerExe @composeArgs --parallel 1 build
if ($LASTEXITCODE -ne 0) { throw 'Image build failed' }
& $dockerExe @composeArgs up -d --wait --wait-timeout 180
if ($LASTEXITCODE -ne 0) { throw 'Containers are not ready; inspect ps/logs' }
```

初始化脚本生成独立随机数据库密码和内部排空令牌；已有文件原样保留，终端只输出文件路径。该文件已被 Git 和镜像构建忽略。不要输出完整的展开 Compose 配置，它含有凭据；日常使用 `config --quiet`。

Compose 项目名为 `aibj-docker-local`：

| 服务 | 作用 | 数据与访问 |
| --- | --- | --- |
| `db` | PostgreSQL 17 | 独立 `aibj_docker` 库；不发布宿主数据库端口 |
| `migrate` | 一次性数据库迁移 | 等待数据库健康；成功退出后才放行 API/Worker |
| `api` | Node.js API | 容器内 `0.0.0.0:8790`，通过 Web 代理访问 |
| `worker` | 异步任务 | 并发 1，与 API 共用业务文件卷 |
| `web` | Caddy + 静态页面 | 仅本机 `127.0.0.1:18780` |

数据库所在的 `default` 网络设置为 `internal: true`，API 和 Worker 另外加入独立的 `egress` 桥接网络，以便访问飞书等外部依赖；Web 只加入 `default` 和 `edge`，数据库不接出站网络。隔离环境没有注入飞书应用凭据，使用独立空库及 `NODE_ENV=development`。此阶段可验容器启动、数据库迁移、首页及就绪接口；真实飞书登录、同步、识别和完整业务操作尚不可用，也不算完成线上替换。不得为方便验证而把正式 `.env` 或生产目录直接挂入容器。

`.dockerignore` 仅放行构建输入；依赖在 Linux 镜像内按 lockfile 安装，不复制 Windows `node_modules`。正式迁移前再固定验收过的镜像 digest，不把当前可变基础镜像标签当成生产版本锁定。

2026-11-18 实际构建中，Docker Hub 的首次 BuildKit 前端拉取遇到网络超时；重试后构建完成，镜像为 `aibj-local-runtime:docker`、`aibj-local-tools:docker` 和 `aibj-local-web:docker`。Web 同时加入内部网络和独立桥接网络，以便仅向宿主机发布 `127.0.0.1:18780`；API、Worker 和数据库仍不发布宿主端口。

## 4. 验收与排查

```powershell
& $dockerExe @composeArgs ps -a
& $dockerExe @composeArgs logs --tail 80 migrate api worker web
Invoke-RestMethod http://127.0.0.1:18780/readyz
(Invoke-WebRequest http://127.0.0.1:18780/).StatusCode
```

应看到 `migrate` 以 0 退出、`db/api/worker/web` 均为 healthy，`/readyz` 返回 `status: ready` 与 `releaseId: docker-local`，首页返回 200。还要实际核验页面引用的静态资源、下载模板及不存在的静态资源返回 404，不能以首页 200 替代完整检查。

2026-11-18 已完成隔离持久化验收：在业务卷写入临时标记，重建数据库、迁移、API、Worker 和 Web 容器后成功回读并清理；`schema_migrations` 重建前后均为 131 条。该结果只证明隔离卷可持久化，不构成正式数据库或业务附件迁移验收。

2026-11-06 已额外用独立临时 Windows Caddy 验证路由：缺失 `.xlsx` 和 `/assets/*.js` 返回 404、现有模板以附件形式返回原字节、前端路由回退首页。该检查没有加载正式 Caddy 配置，也不替代 Linux 镜像的实际静态资源检查。

迁移失败时先保留数据库卷与日志并查明原因。既有迁移脚本会拦截存量库的独占/破坏性 DDL；不要为了启动而自动添加跳过参数或清空卷。

## 5. 数据保留和停机

PostgreSQL 和业务附件分别存放在 `aibj-docker-local_postgres`、`aibj-docker-local_business` 命名卷。保留 Compose 项目名及 `deploy/docker/.env`；随意改变项目名会指向另一组空卷，重生成密码可能使应用无法连接旧卷里的数据库。

仅针对本隔离环境，日常暂停可执行：

```powershell
& $dockerExe @composeArgs stop
```

不要执行 `down -v`、`docker volume prune` 或 Docker Desktop 数据重置。命名卷仅提供容器重建后的持久化，不构成异机备份。正式业务数据接入之前，必须先完成独立备份、还原和数据库/附件一致性验收。

容器给 API/Worker 120 秒退出宽限；真实生产切换仍需既有应用排空与任务状态核验，不能把超时强制停止当作数据安全的停机流程。不要用本文件的 Compose 命令操作现有 Windows 正式服务。

## 6. 正式单机运行与迁移记录

正式 Compose 配置由仓库内基础文件和用户私有的生产覆盖层组成。`compose.production.yaml` 只覆盖正式环境变量、卷和端口，不能单独作为 Compose 项目使用；单独加载它会因为缺少基础服务定义而报 `worker has neither an image nor a build context specified`。

当前正式文件位置：

```text
C:\Users\28400\AIBJ-private-docker-migration-20261118\compose.production.yaml
C:\Users\28400\AIBJ-private-docker-migration-20261118\compose.production.env
C:\Users\28400\AIBJ-private-docker-migration-20261118\docker-production-app.env
```

正式项目的只读核验命令如下。`config --quiet` 不输出展开后的凭据；不要把私有 `.env` 内容写入仓库、日志或聊天。

```powershell
Set-Location D:\AIBJ
$dockerExe = 'D:\Apps\DockerCli\docker.exe'
$prodDir = 'C:\Users\28400\AIBJ-private-docker-migration-20261118'
$prodArgs = @(
  'compose',
  '--project-name', 'aibj-docker-prod',
  '--env-file', (Join-Path $prodDir 'compose.production.env'),
  '-f', 'deploy/docker/compose.yaml',
  '-f', (Join-Path $prodDir 'compose.production.yaml')
)

& $dockerExe @prodArgs config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Production Compose configuration failed' }
& $dockerExe @prodArgs ps -a
```

2026-11-19 已完成正式数据迁移。最终停写快照为 `C:\Users\28400\AIBJ-private-docker-migration-20261118\final-snapshot-20261118-233827`，数据库 dump 约237,229,177字节；数据库恢复后公共表88张、`schema_migrations` 132条、报价记录8993条，数据库约1494MB。业务文件卷 `aibj-docker-prod_prod_business` 与快照逐路径、逐文件大小核对为30,105个文件、总大小12,197,188,378字节，缺失0、额外0、大小不一致0。

正式 release 为 `docker-prod-20261119-000744`。PostgreSQL、API、Worker、Web均健康，迁移容器退出码为0，Worker ready值为8。本机 `http://127.0.0.1:8780/readyz` 和公网 `https://mongo.u622068.nyat.app:19092/readyz` 均HTTP 200并返回该 release；本机和公网首页均HTTP 200，首页引用的17个JS/CSS资源全部HTTP 200。

Windows 服务 `AIBJ-Caddy`、`AIBJ-Watcher`、API和Worker保持停止，维护标记 `D:\AIBJ\deploy\maintenance.json` 保留。不要执行 `Exit-AIBJMaintenance.ps1`，不要直接启动 Windows Caddy 或 Watcher；恢复 Windows 入口前必须先停止 Docker Web 并确认 `8780` 已释放。

本次完成的是单机 Docker 正式切换。数据库和业务卷仍需纳入独立备份、恢复演练、容量监控和后续容灾建设；命名卷本身不能代替异机备份。
