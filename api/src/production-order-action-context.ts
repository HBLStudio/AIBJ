export type Actor = { userId: string | null; unionId: string; name?: string; actingAsRole?: string | null; grayEnabled?: boolean }

export type OrderRow = {
  id: string
  quote_id: string | null
  quote_version: string | number | null
  created_by: string | null
  feishu_record_id: string | null
  create_method: string
  order_type: string | null
  void_status: string | null
  void_confirmed_at?: Date | string | null
  cad_result: string | null
  sample_result: string | null
  remake_result: string | null
  shipped: string | null
  handler_union_id: string | null
  salesperson_union_id: string | null
  payload: unknown
  final_confirmation_from_cad?: boolean
  contract_exported_at: Date | string | null
  workflow_status: string | null
  close_status?: string | null
  close_requested_by_union_id?: string | null
  close_requested_at?: Date | string | null
  close_request_note?: string | null
  close_reviewed_by_union_id?: string | null
  close_reviewed_at?: Date | string | null
  close_review_note?: string | null
  pause_status?: string | null
  pause_requested_by_union_id?: string | null
  pause_requested_at?: Date | string | null
  pause_request_note?: string | null
  pause_confirmed_by_union_id?: string | null
  pause_confirmed_at?: Date | string | null
  pause_confirm_note?: string | null
  labor_status?: string | null
  labor_review_submitted?: boolean
  related_quote_ambiguous?: boolean
  workflow_events?: unknown
  source_skip_labor_confirmation?: boolean | null
  material: string | null
}

export function payloadRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}
}
