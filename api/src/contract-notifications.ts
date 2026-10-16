import type { AppConfig } from '../../shared/config.js'

export function contractEntityUrl(config: AppConfig, id: string) {
  const base = (config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL).replace(/\/$/, '')
  return `${base}/supplier-contracts/${encodeURIComponent(id)}`
}
