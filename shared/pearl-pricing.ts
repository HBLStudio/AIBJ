import { parseDecimal } from "./decimal.js";

export type PearlUnit = "颗" | "厘米";

export type PearlPricingRow = {
  unitPrice?: string;
  quantity?: string;
  fieldValues?: Record<string, string | undefined>;
  referenceSnapshot?: { fields?: Record<string, unknown> };
};

export function normalizePearlUnit(value: unknown): PearlUnit {
  const text = String(value ?? "").trim().toLowerCase();
  return text.includes("厘米") || text === "cm" ? "厘米" : "颗";
}

export function isPearlLengthUnit(value: unknown): boolean {
  return normalizePearlUnit(value) === "厘米";
}

function fieldText(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(fieldText).filter(Boolean).join(" ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return fieldText(record.text ?? record.name ?? record.value);
  }
  return String(value).trim();
}

function firstNumber(fields: Record<string, unknown> | undefined, keys: readonly string[]): number | null {
  if (!fields) return null;
  for (const key of keys) {
    const parsed = parseDecimal(fieldText(fields[key]));
    if (parsed != null && parsed !== 0) return parsed;
  }
  return null;
}

/** 颗用每颗单价，厘米用每厘米单价。「单价」是整条进价，不能当单位价。公式 IFERROR 得到的 0 视为没有报价。 */
export function pearlCatalogUnitPrice(fields: Record<string, unknown> | undefined, unit: unknown): number | null {
  return firstNumber(fields, isPearlLengthUnit(unit) ? ["每厘米单价"] : ["每颗单价"]);
}

function rowField(row: PearlPricingRow, keys: readonly string[]): string {
  for (const key of keys) {
    const fromValues = row.fieldValues?.[key];
    if (fromValues != null && String(fromValues).trim()) return String(fromValues).trim();
    if (key === "unitPrice" && row.unitPrice?.trim()) return row.unitPrice.trim();
    if (key === "quantity" && row.quantity?.trim()) return row.quantity.trim();
  }
  return "";
}

export function pearlUnitOf(row: PearlPricingRow): PearlUnit {
  return normalizePearlUnit(rowField(row, ["unit", "单位"]));
}

export function pearlMeasureAmount(row: PearlPricingRow): number | null {
  const raw = isPearlLengthUnit(pearlUnitOf(row))
    ? rowField(row, ["length", "长度", "珍珠长度"])
    : rowField(row, ["quantity", "数量", "珍珠数量", "件数"]);
  return parseDecimal(raw);
}

export function pearlUnitPrice(row: PearlPricingRow): number | null {
  const explicit = rowField(row, ["unitPrice", "单价", "单价(CNY)", "单价（CNY）"]);
  if (explicit) return parseDecimal(explicit);
  return pearlCatalogUnitPrice(row.referenceSnapshot?.fields, pearlUnitOf(row));
}

export function pearlLiveAmount(row: PearlPricingRow): number {
  const measure = pearlMeasureAmount(row);
  const rate = pearlUnitPrice(row);
  if (measure == null || rate == null) return 0;
  return rate * measure;
}
