import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

function isAibjRepoRoot(dir: string) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name?: unknown }
    return parsed.name === 'aibj'
  } catch {
    return false
  }
}

export function resolveRepoRoot(fromFileUrl: string = import.meta.url): string {
  let dir = path.dirname(fileURLToPath(fromFileUrl))
  const { root } = path.parse(dir)
  while (true) {
    if (isAibjRepoRoot(dir)) return dir
    if (dir === root) break
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return path.resolve(path.dirname(fileURLToPath(fromFileUrl)), '..')
}

const repoRoot = resolveRepoRoot()
export const DEFAULT_FEISHU_APPROVAL_TABLE_ID = 'tblZBI0HaxG4CMKz'
export const DEFAULT_FEISHU_SAVE_TABLE_ID = 'tbldC8NthvRfkYR1'
export const DEFAULT_FEISHU_EXPORT_TABLE_ID = 'tblfhpGJ3Ujp68Lv'
export const DEFAULT_FEISHU_NOTIFICATION_TYPE_TABLE_ID = 'tblBWwiy1tgIMefC'
export const DEFAULT_FEISHU_NOTIFICATION_TABLE_ID = 'tblcAbIt7g7OTNx5'
export const DEFAULT_FEISHU_SYNC_TYPE_TABLE_ID = 'tblV1P4CXEcQw3EI'
export const DEFAULT_FEISHU_SYNC_RECORD_TABLE_ID = 'tblkuSJAZfJi4SmO'
export const DEFAULT_FEISHU_PRE_RECOGNITION_TABLE_ID = 'tblqtubMcCHRtHU3'
export const DEFAULT_FEISHU_PEARL_PRICE_BASE_TOKEN = 'EIH3bJrSDaPR5fsCSc2cweB8nDd'
export const DEFAULT_FEISHU_PEARL_PRICE_TABLE_ID = 'tblB52Zx0dS67NDx'
export const DEFAULT_FEISHU_SUPPLIER_ROSTER_TABLE_ID = 'tblraWidZQV7FxZ9'

const environment = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.enum(['127.0.0.1', '0.0.0.0']).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(8790),
  WEB_BASE_URL: z.string().url().default('http://127.0.0.1:5174'),
  DATABASE_URL: z.string().url().optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  PUBLIC_BASE_URL: z.string().url().optional(),
  // JSON array: [{"app":"partner-a","token":"...","unionId":"ou..."}]
  PUBLIC_QUOTE_API_TOKENS: z.string().optional(),
  PUBLIC_PROJECT_OWNER_GRANTS: z.string().optional(),
  LEGACY_QUOTE_PUBLIC_BASE_URL: z.string().url().default('https://www.u622068.nyat.app:43428'),
  LEGACY_RECORD_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(60000),
  LEGACY_RECORD_BRIDGE_SECRET: z.string().min(32).max(256).optional(),
  FEISHU_APP_ID: z.string().min(1).optional(),
  FEISHU_APP_SECRET: z.string().min(1).optional(),
  FEISHU_OAUTH_REDIRECT_URI: z.string().url().optional(),
  FEISHU_QUOTE_BASE_TOKEN: z.string().min(1).optional(),
  FEISHU_QUOTE_TABLE_ID: z.string().min(1).optional(),
  FEISHU_PRE_RECOGNITION_TABLE_ID: z.string().min(1).optional(),
  FEISHU_LABOR_CONTRACT_BASE_TOKEN: z.string().min(1).optional(),
  FEISHU_NEW_QUOTE_TABLE_ID: z.string().min(1).optional(),
  FEISHU_SUPPLIER_ROSTER_BASE_TOKEN: z.string().min(1).optional(),
  FEISHU_SUPPLIER_ROSTER_TABLE_ID: z.string().min(1).optional(),
  FEISHU_ROLE_BASE_TOKEN: z.string().min(1).optional(),
  FEISHU_ROLE_TABLE_ID: z.string().min(1).optional(),
  FEISHU_SAVE_TABLE_ID: z.string().min(1).optional(),
  FEISHU_EXPORT_TABLE_ID: z.string().min(1).optional(),
  FEISHU_APPROVAL_TABLE_ID: z.string().min(1).optional(),
  FEISHU_NOTIFICATION_TYPE_TABLE_ID: z.string().min(1).optional(),
  FEISHU_NOTIFICATION_TABLE_ID: z.string().min(1).optional(),
  FEISHU_SYNC_TYPE_TABLE_ID: z.string().min(1).optional(),
  FEISHU_SYNC_RECORD_TABLE_ID: z.string().min(1).optional(),
  FEISHU_PRODUCTION_ORDER_BASE_TOKEN: z.string().min(1).optional(),
  FEISHU_PRODUCTION_ORDER_TABLE_ID: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  OPENAI_BASE_URL: z.string().url().default('https://ai98pro.xyz/v1'),
  OPENAI_MODEL: z.string().min(1).default('gpt-6.2-sol'),
  OPENAI_PRODUCTION_SKU_PROMPT: z.string().min(1).optional(),
  FEISHU_PRODUCTION_PROGRESS_CHAT_ID: z.string().regex(/^oc_[a-z0-9]+$/).optional(),
  PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE: z.enum(['business', 'follower']).default('follower'),
  PRODUCTION_PROGRESS_ENABLED: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  FEISHU_PEARL_PRICE_BASE_TOKEN: z.string().min(1).optional(),
  FEISHU_PEARL_PRICE_TABLE_ID: z.string().min(1).optional(),
  FEISHU_EVENT_VERIFICATION_TOKEN: z.string().min(1).optional(),
  FEISHU_EVENT_ENCRYPT_KEY: z.string().min(1).optional(),
  AUTH_SESSION_COOKIE: z.string().min(1).default('aibj_session'),
  AIBJ_RELEASE_ID: z.string().min(1).max(128).optional(),
  BUSINESS_DATA_DIR: z.string().min(1).default('./data'),
  WORKER_STOP_FILE: z.string().min(1).optional(),
  WORKER_READY_FILE: z.string().min(1).optional(),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60000).default(2000),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  JOB_LEASE_MS: z.coerce.number().int().min(1000).max(300000).default(60000),
  EXTERNAL_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
  PRODUCTION_WORKSPACE_TEST_ONLY: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  INTERNAL_DRAIN_TOKEN: z.string().min(16).optional(),
  SUPPLIER_COLLABORATION_ENV: z.enum(['开发', '测试', '正式']).optional(),
  SUPPLIER_COLLABORATION_KEY_ID: z.string().min(1).optional(),
  SUPPLIER_COLLABORATION_SECRET: z.string().min(16).optional(),
  SUPPLIER_COLLABORATION_BASE_URL: z.string().url().optional(),
  SUPPLIER_COLLABORATION_DATA_SCOPE: z.enum(['正式业务', '隔离测试']).optional(),
  SUPPLIER_COLLABORATION_SNAPSHOT_V2: z.enum(['true', 'false']).optional(),
})

export type AppConfig = z.infer<typeof environment>

function normalizeEmptyEnv(source: NodeJS.ProcessEnv) {
  return Object.fromEntries(Object.entries(source).map(([key, value]) => [key, value === '' ? undefined : value]))
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = environment.parse(normalizeEmptyEnv(source))
  return {
    ...parsed,
    BUSINESS_DATA_DIR: path.isAbsolute(parsed.BUSINESS_DATA_DIR)
      ? parsed.BUSINESS_DATA_DIR
      : path.resolve(repoRoot, parsed.BUSINESS_DATA_DIR),
  }
}

export function preRecognitionTableId(config: Pick<AppConfig, 'FEISHU_PRE_RECOGNITION_TABLE_ID'>) {
  return config.FEISHU_PRE_RECOGNITION_TABLE_ID ?? DEFAULT_FEISHU_PRE_RECOGNITION_TABLE_ID
}

export function pearlPriceBaseToken(config: Pick<AppConfig, 'FEISHU_PEARL_PRICE_BASE_TOKEN'>) {
  return config.FEISHU_PEARL_PRICE_BASE_TOKEN ?? DEFAULT_FEISHU_PEARL_PRICE_BASE_TOKEN
}

export function pearlPriceTableId(config: Pick<AppConfig, 'FEISHU_PEARL_PRICE_TABLE_ID'>) {
  return config.FEISHU_PEARL_PRICE_TABLE_ID ?? DEFAULT_FEISHU_PEARL_PRICE_TABLE_ID
}

export function supplierRosterBaseToken(config: Pick<AppConfig, 'FEISHU_SUPPLIER_ROSTER_BASE_TOKEN' | 'FEISHU_LABOR_CONTRACT_BASE_TOKEN'>) {
  return config.FEISHU_SUPPLIER_ROSTER_BASE_TOKEN ?? config.FEISHU_LABOR_CONTRACT_BASE_TOKEN
}

export function supplierRosterTableId(config: Pick<AppConfig, 'FEISHU_SUPPLIER_ROSTER_TABLE_ID'>) {
  return config.FEISHU_SUPPLIER_ROSTER_TABLE_ID ?? DEFAULT_FEISHU_SUPPLIER_ROSTER_TABLE_ID
}
