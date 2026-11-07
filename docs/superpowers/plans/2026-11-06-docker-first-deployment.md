# Docker 首阶段安装与隔离部署 Implementation Plan

> **For agentic workers:** 使用 superpowers:executing-plans 逐项实施；当前请求已授权安装与部署准备，不重复请求普通文件修改许可。

**Goal:** 安装当前主机可用的 Docker 工具并提供独立数据库、文件卷及本机端口的容器部署；系统前置条件具备后完成真实启动验证。

**Architecture:** 本阶段使用 Linux 容器运行 API、Worker、静态 Web/Caddy 与 PostgreSQL 17。Compose 固定连接独立容器数据库，不读取现网 .env、不挂载生产 data；正式迁移与双机 HA 仍按主方案分阶段执行。

**Tech Stack:** Docker Desktop/Engine、Compose、Node.js 24.16.0、PostgreSQL 17、Caddy 2。

**Spec:** `docs/Docker迁移与局域网双机容灾方案-20261106.md`；本轮用户要求“先安装Docker并用Docker部署”。

## Global Constraints

- 本机尚未启用 VirtualMachinePlatform/WSL；当前未提权。Docker Desktop 用户安装已因缺少 Windows 功能退出，禁止绕过管理员限制或自行重启生产主机。
- 夜间影响规则保持；公网仍由既有 Publish/SOP 管理。此阶段不迁移真实业务库，不改 FRP。
- 当前工作区有其他界面任务，使用独立 Docker 文件及配置测试，保留其他改动。
- 镜像只接收构建白名单；不得包含 .env、data、releases、logs、.git。
- 容器数据库不发布宿主端口；Web 仅绑定 127.0.0.1:18780。内部网络禁止外网访问。
- 保持默认 API_HOST=127.0.0.1，仅显式配置允许容器监听 0.0.0.0；拒绝其他监听值。

## Review Focus

- 镜像构建意外复制生产凭据/附件：白名单构建上下文及 Dockerfile 检查。
- 重复初始化覆盖密码导致卷失联：真实临时文件测试，已存在时不改写。
- 将容器暴露到宿主所有网卡：解析实际 Compose 配置验证绑定与内部网络。
- API 监听配置破坏原 Windows 默认行为：默认、显式容器地址、非法地址回归。
- 无 Docker daemon 时宣称部署成功：真实 info/build/up/健康验证未通过就明确记为未部署。

## Task 1: 工具安装与前置条件

- [x] 核查 Windows、CPU 虚拟化、内存、磁盘、WSL 及当前 release。
- [x] 下载官方 Docker Desktop 4.98.0，校验 winget SHA-256 与 Docker Inc 数字签名。
- [x] 尝试无提权用户安装，读取日志确认 VirtualMachinePlatform 阻断。
- [x] 安装官方 Docker CLI 29.9.3 / Compose v5.7.0，版本命令通过；CLI 用户 PATH 已添加。
- [ ] 在获准的夜间条件下启用 WSL/虚拟化并重启后，完成 Desktop/Engine 安装及 daemon 验证。

## Task 2: 容器配置与安全默认值

**Files:** `Dockerfile`、`.dockerignore`、`deploy/docker/compose.yaml`、`deploy/docker/Caddyfile`、`scripts/docker/init-env.mjs`、`scripts/docker/init-env.test.mjs`、`shared/config.ts`、`api/src/config-container-host.test.ts`。

- [x] 先添加并运行监听地址与初始化不覆盖/独立随机凭据测试，观察预期失败。
- [x] 最小修改监听地址 schema，默认仍回环；实现随机环境文件初始化，不打印秘密。
- [x] 编写多阶段镜像，包含 Web 构建、API/Worker 编译、生产依赖与业务模板；迁移工具为独立 target。真实 Linux 构建待 Engine 可用后验证。
- [x] Compose 组合独立 PG、一次性迁移、API、Worker、Caddy，明确持久化卷、健康检查、停机窗口。
- [x] 定向测试 13/13、API 类型检查、ESLint 通过；实际 Compose 解析与 Caddy validate 通过。环境文件重复初始化哈希相同，空环境被 Compose 拒绝。

## Task 3: 运行验证与交付

**Files:** `deploy/docker/README.md`、`docs/开发文档.md`、`docs/会话与决策记录.md`。

- [ ] daemon 可用后 build/up，核验迁移、四个服务健康、首页/readyz/静态资源、卷重建数据保留。
- [x] daemon 仍受 Windows 前置条件阻断；`docker info` 返回退出码 1，错误为本地 `docker_engine` 管道不存在。保留实际错误和可复用安装包，不声称真实构建或部署已通过。
- [x] README、开发文档和会话记录已记录已安装/未安装组件、验证范围、剩余管理员/夜间动作；本任务未改变活动 release。

## 执行记录

- 2026-11-06：使用当前 `codex/labor-reliability-20261106` 工作区，只修改本任务文件；其他会话正在修改界面和业务文件，不合并、不提交这些改动。
- Ruling: Windows 功能启用和重启留到获准的夜间维护窗口；当前仅完成可无提权安装的 CLI/Compose 及独立部署配置。原因是安装日志明确要求管理员启用 VirtualMachinePlatform，用户已要求影响线上操作放在夜间；代价是本轮无法完成真实容器启动。
- Ruling: 首次容器部署使用独立空库、文件卷及内部网络。原因是正式数据迁移前尚未具备已验备份/还原和一致性窗口；代价是真实飞书登录及完整业务功能需后续独立验证。
- 验证证据：`.tmp/docker-install/tests-{red,green,final}.log`、`api-types.log`、`lint-final.log`、`caddy-validate.log`、`compose-empty-env.log`、`docker-info.log`。只记录安全摘要，不输出展开后的数据库 URL 或令牌。
- 最终独立审查：发现缺失根路径 Excel 模板会被 SPA fallback 返回 200。已用独立临时 Caddy 实际复现 200≠404，再补 `*.xlsx` 下载路由；复验缺失 XLSX/JS 均 404、存在模板字节及 attachment 响应正确、前端路由仍返回首页。证据 `caddy-routing-{red,green}.log`；修复后 Caddy validate 通过。审查指出的两份项目记录待更新已完成。
- Final: Ruling: Linux 镜像构建、原生依赖、空库迁移、容器健康、负载下排空及重建持久化保留待 Engine 可用后实测；静态审查不替代运行验收。生产迁移/双机接管属于后续主方案，不在本隔离配置上冒充已完成。安装来源和版本已由主执行过程核验。
- 2026-11-06 18:30 左右：现有本机入口 `127.0.0.1:8780/readyz` 实际返回 `ready`、release `20261106-171705157`。临时路由验证使用独立回环端口及测试目录，进程已退出，没有 reload 正式 Caddy。
