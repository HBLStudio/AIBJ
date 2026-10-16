export function formatDateTime(value: string | Date | null | undefined) {
  return value ? new Date(value).toLocaleString('zh-CN') : '—'
}

export function formatAgeSeconds(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined || seconds <= 0) return '无排队'
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟`
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}
