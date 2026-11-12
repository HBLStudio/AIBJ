import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import console from 'node:console'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const source = args[0]
if (!source || args.length !== 1) throw new Error('usage: node scripts/prepare-legacy-record-bridge.mjs <old-project-directory> (read-only)')
const original = await readFile(path.join(path.resolve(source), 'server.js'), 'utf8')
const hook = 'async function handleApi(req, res, url) {'
if (original.split(hook).length !== 2) throw new Error('old_server_hook_missing_or_ambiguous')
if (original.includes('aibjRecordBridge')) throw new Error('old_server_already_contains_bridge_hook')
const addition = `let aibjRecordBridge;
async function handleApi(req, res, url) {
  if (url.pathname.startsWith("/api/integrations/aibj/records/")) {
    if (!aibjRecordBridge) {
      const { createLegacyRecordHost } = require("./src/server/aibj-record-bridge/legacy-record-host.cjs");
      aibjRecordBridge = createLegacyRecordHost({
        secret: process.env.LEGACY_RECORD_BRIDGE_SECRET,
        loadRoles: getDraftRoleConfiguration,
        resolveRoles: roleConfiguration.getConfiguredRoleContext,
        tenantToken: getTenantAccessToken,
        roleVersion: ROLE_CONTEXT_VERSION,
        readQuote: getParseRecord,
        readLabor: getLaborFeeConfirmation,
        preview: handleUploadPreview,
      });
    }
    await aibjRecordBridge(req, res, url);
    return;
  }`
const prepared = original.replace(hook, addition)
const output = path.join(root, '.tmp', 'legacy-record-bridge-review')
await mkdir(output, { recursive: true })
const before = path.join(output, 'server-before.js')
const after = path.join(output, 'server-after.js')
await writeFile(before, original)
await writeFile(after, prepared)
const diff = spawnSync('git', ['diff', '--no-index', '--', before, after], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, windowsHide: true })
if (diff.status !== 1 || !diff.stdout.includes('@@')) throw new Error('bridge_patch_generation_failed')
const patch = diff.stdout.replace(/^diff --git .+$/m, 'diff --git a/server.js b/server.js').replace(/^--- .+$/m, '--- a/server.js').replace(/^\+\+\+ .+$/m, '+++ b/server.js')
await writeFile(path.join(output, 'old-server.patch'), patch)
for (const file of ['legacy-record-host.cjs', 'legacy-record-bridge.cjs', 'legacy-record-format.cjs']) await copyFile(path.join(root, 'integrations', file), path.join(output, file))
await writeFile(path.join(output, '说明.txt'), '此目录仅供审查，未修改旧项目或启用服务。\n接入须先获准：备份旧系统入口文件；应用补丁；将三个适配文件复制至旧项目 src/server/aibj-record-bridge；两侧配置同一随机专用密钥；按各自发布流程重启并验收。密钥不进入补丁、地址、浏览器或业务数据。\n尚未配置时，新系统原有旧记录链接保持不变。\n')
console.log('已生成旧系统最小接入补丁及三个适配文件；旧项目未修改。')
console.log(output)
