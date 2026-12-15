import { formatDecimal } from "../../shared/decimal";
import { isNonnegativeDecimal } from './decimalValidation';
import { DETAIL_GROUPS } from "../../shared/detail-rules";
import { normalizeStoredMaterial } from "../../shared/quote-product-options";
import { isGoldMaterial } from "../../shared/quote-material";
import { stoneMaterialText } from "../../shared/quote-calculation";
import { stonePricingType } from "../../shared/stone-pricing";
import { isReferenceAuditTimeField, isReferenceDateOperator, isReferenceNumberOperator, isReferenceSpecificationField, type ReferenceColumnOperator } from "../../shared/reference-field-types";
import type { ReferenceTableRecord } from "./ReferenceTableModal";
import type { QuoteRow } from "./quoteTypes";
import type { QuoteCalculation } from "../../shared/quote-calculation";

export const GROUPS = DETAIL_GROUPS;
export const CASTING_FEE_GROUP = "倒模费";
export type GroupKey = (typeof GROUPS)[number];

export type DetailRow = {
  id: string;
  groupKey: string;
  sourceType: "reference" | "custom";
  referenceBusinessId?: string;
  referenceCategory?: string;
  referenceSnapshot?: { fields?: Record<string, unknown> };
  auxiliaryInfo: string;
  imageUrl?: string;
  unitPrice: string;
  quantity: string;
  subtotal: string;
  note: string;
  fieldValues?: Record<string, string | undefined>;
  invalidNumbers?: Record<string, string>;
};

export type Column = { key: string; label: string; editable: boolean };

export type ReferenceColumnFilter = { field: string; values: string[]; empty?: "empty" | "not_empty"; operator?: ReferenceColumnOperator };

export function applyReferenceColumnFilter(
  current: ReferenceColumnFilter[],
  field: string,
  filter: { values: string[]; empty?: "empty" | "not_empty"; operator?: string },
): ReferenceColumnFilter[] {
  if (!filter.empty && filter.values.length === 0) return current.filter((item) => item.field !== field);
  const operator = isReferenceNumberOperator(filter.operator)
    ? filter.operator
    : isReferenceAuditTimeField(field) && isReferenceDateOperator(filter.operator)
      ? filter.operator
      : undefined
  const next: ReferenceColumnFilter = {
    field,
    values: filter.values,
    ...(filter.empty ? { empty: filter.empty } : {}),
    ...(operator ? { operator } : {}),
  };
  const index = current.findIndex((item) => item.field === field);
  return index < 0 ? [...current, next] : current.map((item, itemIndex) => (itemIndex === index ? next : item));
}

export type PickerState = {
  groupKey: GroupKey;
  rowId?: string;
  label: string;
  category: string;
  records: ReferenceTableRecord[];
  page: number;
  pageSize: number;
  total: number;
  columns: string[];
  availableColumns: string[];
  filterFields: Array<{ label: string; type: "text" | "select" | "number" | "image" | "date"; options: string[] }>;
  hiddenColumns: string[];
  columnFilters: ReferenceColumnFilter[];
  sortField: string;
  sortDirection: "asc" | "desc";
  refreshKey: number;
  cascadeFilters?: Array<{ field: string; value: string }>;
  search: string;
  loading: boolean;
  error: string | null;
};

export type QuoteDetailProps = {
  quoteId: string;
  material: string;
  style: string;
  recognitionResult?: string | null;
  recognitionDetails: NonNullable<QuoteRow["recognitionDetails"]>;
  onSaveStateChange?: (state: { canSave: boolean; saving: boolean; save: () => Promise<boolean>; changeSeq?: number; dirtyLabels?: string[]; validate?: () => string | null; loadError?: string | null }) => void;
  canConfigureReferenceTables: boolean;
  canEdit: boolean;
  isSalesView: boolean;
  onCalculationChange?: (calculation: QuoteCalculation) => void;
  calculationFieldOverrides?: Record<string, unknown>;
  groupFilter?: readonly GroupKey[];
  showQuoterFormula?: boolean;
  showDetailSection?: boolean;
  syncRows?: DetailRow[];
  syncMarksDirty?: boolean;
  syncSourceRecordId?: string;
  onSyncSaved?: () => void;
  endpointBase?: string;
};

export const CATEGORIES: Record<GroupKey, string> = {
  链条明细: "链条表",
  配件明细: "配件表",
  石头明细: "石头表",
  链条电镀费: "链条电镀费表",
  倒模电镀费: "倒模电镀费表",
  焊接费: "焊接费表",
  利润: "利润表",
  其他费: "其他费表",
  石位链工费: "石位链工费表",
  镶工费: "镶工费表",
  版费: "版费表",
  执抛费: "执抛费表",
  胚底费: "胚底费表",
  珍珠费: "珍珠费表",
};

const GROUP_ALIASES: Record<string, string> = {
  链条电镀费明细: "链条电镀费",
  倒模电镀费明细: "倒模电镀费",
  焊接费明细: "焊接费",
  利润明细: "利润",
  其他费明细: "其他费",
  石位链工费明细: "石位链工费",
  镶工费明细: "镶工费",
  版费明细: "版费",
  执抛费明细: "执抛费",
  胚底费明细: "胚底费",
  珍珠费明细: "珍珠费",
};

export const normalizeGroupKey = (key: string) => GROUP_ALIASES[key] ?? key;

const GROUP_LABELS: Record<string, string> = {
  链条电镀费: "链条电镀费明细",
  倒模电镀费: "倒模电镀费明细",
  焊接费: "焊接费明细",
  利润: "利润明细",
  其他费: "其他费明细",
  石位链工费: "石位链工费明细",
  镶工费: "镶工费明细",
  版费: "版费明细",
  执抛费: "执抛费明细",
  胚底费: "胚底费明细",
  珍珠费: "珍珠费明细",
  基础工费: "基础工费明细",
  补口费: "补口费明细",
};

export const groupLabel = (key: string) => key === CASTING_FEE_GROUP ? CASTING_FEE_GROUP : GROUP_LABELS[key] ?? key;

export const stoneType = (row: DetailRow) => {
  return stonePricingType(`${stoneMaterialText(row)} ${row.auxiliaryInfo}`);
};

export const isCtSwitchableStone = (row: DetailRow) => {
  const type = stoneType(row);
  return type === "天然钻" || type === "培育钻";
};

export const isStoneCtUnit = (row: DetailRow) => {
  const unit = String(row.fieldValues?.unit ?? row.fieldValues?.["单位"] ?? "").trim().toLowerCase();
  return unit !== "pcs" && unit !== "粒";
};

export const STONE_COLUMN_ORDER = [
  "unit",
  "unitPrice",
  "stoneWeight",
  "loss",
  "quantity",
  "subtotal",
  "note",
];

export const family = (material: string) =>
  normalizeStoredMaterial(material) === "铜"
    ? "铜"
    : normalizeStoredMaterial(material) === "金" || isGoldMaterial(material)
      ? "金"
      : "S925";

export const text = (value: unknown, depth = 0): string => {
  if (depth > 8) return "";
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => text(item, depth + 1)).filter(Boolean).join("、");
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value && typeof value === "object") {
    return text(
      (value as Record<string, unknown>).text
        ?? (value as Record<string, unknown>).name
        ?? (value as Record<string, unknown>).value,
      depth + 1,
    );
  }
  return "";
};

export const refId = (value: unknown) => text(value).split(/[，,]/, 1)[0]?.trim() ?? "";
export const pieces = (value: string) => value.split(/[；;\n]/).map((item) => item.trim()).filter(Boolean);
export const extra = (value: string) => pieces(value).find((item) => item.startsWith("识别补充：") || item.startsWith("识别补充:"))?.replace(/^识别补充[：:]\s*/, "") ?? "";
export const numericExtra = (value: string) => value.match(/[-+]?\d+(?:\.\d+)?/)?.[0] ?? value;
export const extraUnit = (value: string) => {
  const unit = extra(value).match(/[a-z]+/i)?.[0]?.toLowerCase();
  return unit === "in" ? "inch" : unit === "inch" || unit === "cm" || unit === "m" ? unit : "";
};

export const formatSpecification = (label: string, value: string) =>
  isReferenceSpecificationField(label) && value && !/mm\s*$/i.test(value)
    ? `${value}mm`
    : value;

export const numeric = (value: string) => {
  const parsed = Number(value.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
};

export function updateDetailCell(row: DetailRow, key: string, value: string, numericField: boolean): DetailRow {
  if (numericField && value !== '' && !isNonnegativeDecimal(value)) {
    return { ...row, invalidNumbers: { ...row.invalidNumbers, [key]: value } };
  }
  const next = {
    ...row,
    fieldValues: { ...row.fieldValues, [key]: value },
    ...(key in row ? { [key]: value } : {}),
  };
  if (row.invalidNumbers?.[key] !== undefined) {
    next.invalidNumbers = { ...row.invalidNumbers };
    delete next.invalidNumbers[key];
    if (!Object.keys(next.invalidNumbers).length) delete next.invalidNumbers;
  }
  return next;
}

export function detailNumberError(rows: DetailRow[]) {
  return rows.some(row => row.invalidNumbers) ? 'quote_detail_number_invalid' : null;
}
export const unitMeters = (unit: string) => unit === "inch" || unit === "英寸" ? 0.0254 : unit === "cm" || unit === "厘米" ? 0.01 : 1;
export const formatNumeric = (value: number) => formatDecimal(value);
export const isChainInchUnit = (unit: string) => {
  const normalized = unit.trim().toLowerCase();
  return normalized === "inch" || normalized === "英寸" || normalized === "in";
};

/** 明细单位开关展示一律大写英文字母；内部仍存 颗/厘米、ct/pcs、cm/inch。 */
export function displayQuoteUnitLabel(unit: string): string {
  const trimmed = unit.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (trimmed === "颗" || trimmed === "粒" || lower === "pcs") return "PCS";
  if (trimmed === "厘米" || lower === "cm") return "CM";
  if (trimmed === "英寸" || lower === "inch" || lower === "in") return "INCH";
  if (lower === "ct") return "CT";
  if (trimmed === "米" || lower === "m") return "M";
  return /[A-Za-z]/.test(trimmed) ? trimmed.toUpperCase() : trimmed;
}
export const catalogChainRateUnit = (unit: string): "m" | "cm" | "inch" => {
  const normalized = unit.trim().toLowerCase();
  if (isChainInchUnit(normalized)) return "inch";
  if (normalized === "cm" || normalized === "厘米") return "cm";
  return "m";
};
export const wearingChainUnit = (unit: string): "cm" | "inch" => isChainInchUnit(unit) ? "inch" : "cm";
/** cm 展示每米费率，inch 展示每英寸费率，避免把目录每米值当成每厘米。 */
export const wearingChainRateUnit = (unit: string): "m" | "inch" => isChainInchUnit(unit) ? "inch" : "m";

const CHAIN_RATE_DECIMALS = 6;

export function convertChainRates(values: Record<string, string | undefined>, fromUnit: string, toUnit: string) {
  const factor = unitMeters(toUnit) / unitMeters(fromUnit);
  if (factor === 1) return values;
  return Object.fromEntries(Object.entries(values).map(([key, value]) => {
    const parsed = value == null ? null : numeric(value);
    return [key, parsed == null ? value : formatDecimal(parsed * factor, CHAIN_RATE_DECIMALS)];
  }));
}
