export const RETIRED_FEISHU_LOG_PROJECTION_JOBS = [
  'feishu.quote.save-record',
  'feishu.labor.save-record',
  'feishu.contract.save-record',
  'feishu.contract.export-record',
  'feishu.quote.comment.archive',
  'feishu.labor.comment.archive',
  'feishu.sync_record.project',
] as const

export type RetiredFeishuLogProjectionJob = (typeof RETIRED_FEISHU_LOG_PROJECTION_JOBS)[number]

const RETIRED_JOB_TYPE_SET = new Set<string>(RETIRED_FEISHU_LOG_PROJECTION_JOBS)

export function isRetiredFeishuLogProjectionJob(jobType: string): jobType is RetiredFeishuLogProjectionJob {
  return RETIRED_JOB_TYPE_SET.has(jobType)
}
