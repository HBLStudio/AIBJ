# Docker 本机隔离部署

## 当前状态（2026-11-18）

Docker Engine 已可用，`docker info` 返回 `linux 29.9.2`。本轮已完成 Compose 项目 `aibj-docker-local` 的 Linux 镜像构建、容器启动、空库迁移、健康检查和命名卷重建持久化验收。

当前隔离入口为 `http://127.0.0.1:18780`，只绑定本机；`/readyz` 返回 `status=ready`、`releaseId=docker-local`。PostgreSQL、API、Worker 和 Web 均为健康状态，迁移容器以退出码 0 结束。

本轮没有导入正式数据库、正式业务附件或飞书凭据，没有修改 FRP，也没有把 Docker 入口切到公网。原 Windows 正式服务 `AIBJ-Caddy`、`AIBJ-Watcher` 仍在运行，正式入口 `8780` 和活动 API `8791` 仍由原版本提供服务。Docker 入口与正式入口并行存在，不能把本机隔离验收写成正式切流完成。

首次记录（2026-11-06）：Docker CLI/Compose 已安装，配置静态校验通过；Docker Desktop/Engine 因 Windows 前置条件缺失而未安装成功，尚未构建镜像或启动容器。

本配置用于先验证本项目的 Linux 容器运行环境。真实业务库、业务文件迁移和双机接管按 [Docker 迁移与局域网双机容灾方案](../../docs/Docker迁移与局域网双机容灾方案-20261106.md) 分阶段执行。公网更新仍以 [更新发布 SOP](../../docs/更新发布SOP.md) 为准。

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

网络设置为 `internal: true`，没有注入飞书应用凭据，使用独立空库及 `NODE_ENV=development`。此阶段可验容器启动、数据库迁移、首页及就绪接口；真实飞书登录、同步、识别和完整业务操作尚不可用，也不算完成线上替换。不得为方便验证而把正式 `.env` 或生产目录直接挂入容器。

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
