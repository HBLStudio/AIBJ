import { matchingDetailRows, detailFieldText } from "../../shared/detail-row-match.js";
import { quotePayloadFields } from "./quote-payload.js";

export const EDITABLE_GROUPS = new Set([
  "链条明细", "配件明细", "石头明细", "链条电镀费", "链条电镀费明细",
  "倒模电镀费", "倒模电镀费明细", "焊接费", "焊接费明细", "利润", "利润明细",
  "其他费", "其他费明细", "石位链工费", "石位链工费明细", "镶工费", "镶工费明细",
  "版费", "版费明细", "执抛费", "执抛费明细", "胚底费", "胚底费明细",
  "珍珠费", "珍珠费明细", "倒模费", "基础工费", "补口费",
]);

export const GROUP_ALIASES: Record<string, string> = {
  "链条电镀费明细": "链条电镀费", "倒模电镀费明细": "倒模电镀费", "焊接费明细": "焊接费",
  "利润明细": "利润", "其他费明细": "其他费", "石位链工费明细": "石位链工费",
  "镶工费明细": "镶工费", "版费明细": "版费", "执抛费明细": "执抛费",
  "胚底费明细": "胚底费", "珍珠费明细": "珍珠费",
};

export const SALES_SYNC_GROUPS = new Set(["链条明细", "配件明细", "石头明细", "珍珠费"]);
export const DETAIL_SAVE_VALIDATION_ERRORS = new Set([
  "detail_rows_invalid", "detail_row_invalid", "detail_group_not_editable", "detail_source_type_invalid",
  "detail_reference_required", "detail_reference_category_invalid", "detail_numeric_invalid",
]);

export type QuoteDetailRow = {
  id: string;
  groupKey: string;
  sourceType: "reference" | "custom";
  referenceBusinessId?: string;
  referenceCategory?: string;
  referenceSnapshot?: { sourceVersion: number; fields: Record<string, unknown> };
  fieldValues?: Record<string, string>;
  auxiliaryInfo: string;
  imageUrl?: string;
  unitPrice: string;
  quantity: string;
  subtotal: string;
  note: string;
};

export function allowedRowsForQuote(rows: QuoteDetailRow[], quote: { payload?: unknown }) {
  const fields = quotePayloadFields(quote.payload);
  return matchingDetailRows(rows, detailFieldText(fields.材质), detailFieldText(fields.款式));
}
