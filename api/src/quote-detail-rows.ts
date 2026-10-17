import { matchingDetailRows, detailFieldText } from "../../shared/detail-row-match.js";
import { calculateCastingWeight, formatCalculationNumber } from "../../shared/quote-calculation.js";
import { hasCastingFee } from "../../shared/casting-rules.js";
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

export function castingFeeSuppressedFromRows(rows: QuoteDetailRow[]) {
  return !rows.some((row) => row.groupKey === "倒模费");
}

/** Repair legacy detail sets while preserving an explicit user deletion. */
export function ensureCastingFeeRow(
  rows: QuoteDetailRow[],
  fields: Record<string, unknown>,
  material: string,
  style: string,
  suppressed = false,
) {
  const withoutCastingFee = rows.filter((row) => row.groupKey !== "倒模费");
  if (suppressed || !hasCastingFee(material, style)) return withoutCastingFee;
  const existing = rows.find((row) => row.groupKey === "倒模费");
  const weight = calculateCastingWeight(fields);
  // Keep an existing row when the product weight is blank/zero. Saved subtotals
  // can be intentional manual values, and dropping the row would reset the fee.
  if (!(weight > 0)) return existing ? rows : withoutCastingFee;
  const automaticSubtotal = existing
    ? formatCalculationNumber(Number(existing.unitPrice || "0") * Number(existing.quantity || "0"))
    : "";
  const hasManualSubtotal = Boolean(existing?.subtotal.trim())
    && formatCalculationNumber(Number(existing!.subtotal)) !== automaticSubtotal;
  const fee: QuoteDetailRow = {
    id: existing?.id ?? "ai:倒模费",
    groupKey: "倒模费",
    sourceType: "custom",
    auxiliaryInfo: "倒模重量 × 0.4",
    unitPrice: "0.4",
    quantity: formatCalculationNumber(weight),
    subtotal: hasManualSubtotal ? existing!.subtotal : formatCalculationNumber(weight * 0.4),
    note: existing?.note ?? "",
  };
  return existing
    ? rows.map((row) => row.groupKey === "倒模费" ? fee : row)
    : [...withoutCastingFee, fee];
}
