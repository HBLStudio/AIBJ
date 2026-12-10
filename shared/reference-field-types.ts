import { formatDecimalText, formatUnitWeightText, parseDecimal } from "./decimal.js";
import { isStoneSpecificationDimensionField, parseStoneSpecificationDimension } from "./stone-specification.js";

export type ReferenceFilterFieldType = "text" | "select" | "number" | "image" | "date";
export const REFERENCE_NUMBER_OPERATORS = [
  "equals",
  "notEquals",
  "greaterThan",
  "greaterOrEqual",
  "lessThan",
  "lessOrEqual",
  "between",
] as const;
export type ReferenceNumberOperator = (typeof REFERENCE_NUMBER_OPERATORS)[number];
export const REFERENCE_DATE_OPERATORS = [
  "equals",
  "before",
  "after",
  "onOrBefore",
  "onOrAfter",
  "between",
] as const;
export type ReferenceDateOperator = (typeof REFERENCE_DATE_OPERATORS)[number];
export type ReferenceColumnOperator = ReferenceNumberOperator | ReferenceDateOperator;

export const MAX_REFERENCE_FIELD_IMAGES = 20;
export const DATA_WORKSPACE_DUPLICATE_COLUMN = "重复判断";
export const DATA_WORKSPACE_DUPLICATE_MARK = "!";

export function isDataWorkspaceDuplicateColumn(name: string): boolean {
  return name === DATA_WORKSPACE_DUPLICATE_COLUMN;
}

export function isReferenceImageField(key: string): boolean {
  return /图片|图样|image|附件|attachment/i.test(key);
}

export function isReferenceNumericField(key: string): boolean {
  if (key === "货期") return true;
  if (isStoneSpecificationDimensionField(key)) return true;
  if (/^(USD|EUR|AUD|GBP|JPY)汇率$/.test(key)) return true;
  if (!key || isReferenceImageField(key)) return false;
  if (/规格|形状|材质|名称|颜色|等级|标识|SKU|商品|单位$/.test(key)) return false;
  return /单价|价格|工费|重量|金重|折足重|补口费|电镀费|损耗|数量|粒数|件数|金额|克重|利润|版费|胚底费|CNY|\(g\)|\(ct\)|\(cm\)|\(inch\)|\/CM|一米|不足米/.test(key);
}

export function isUnitWeightField(key: string): boolean {
  return /单位重量/.test(key);
}

export function isReferenceDateField(key: string): boolean {
  if (!key || isReferenceImageField(key) || isReferenceAuditTimeField(key)) return false;
  return /日期/.test(key);
}

const REFERENCE_SPECIFICATION_LABELS = new Set([
  "链条规格",
  "链条规格(mm)",
  "配件规格",
  "配件规格(mm)",
  "石头规格",
  "规格",
  "石头尺寸",
]);

export function isReferenceSpecificationField(label: string): boolean {
  return REFERENCE_SPECIFICATION_LABELS.has(label);
}

export function storedSpecificationFilterValue(label: string, value: string): string {
  const trimmed = value.trim();
  if (!isReferenceSpecificationField(label)) return trimmed;
  const stripped = trimmed.replace(/mm\s*$/i, "").trim();
  return stripped || trimmed;
}

export function formatReferenceFieldValue(label: string, value: string | undefined): string {
  if (value == null || value === "") return "";
  if (!isReferenceNumericField(label)) return value;
  if (isStoneSpecificationDimensionField(label)) {
    const parsed = parseStoneSpecificationDimension(value);
    return parsed == null ? "" : String(parsed);
  }
  if (isUnitWeightField(label)) return formatUnitWeightText(value) || value;
  if (/^(石头重量(?:\(ct\))?|重量)$/.test(label)) {
    const parsed = parseDecimal(value);
    return parsed == null ? value : String(parsed);
  }
  return formatDecimalText(value) || value;
}

export function isReferenceNumberOperator(value: unknown): value is ReferenceNumberOperator {
  return typeof value === "string" && (REFERENCE_NUMBER_OPERATORS as readonly string[]).includes(value);
}

export function isReferenceDateOperator(value: unknown): value is ReferenceDateOperator {
  return typeof value === "string" && (REFERENCE_DATE_OPERATORS as readonly string[]).includes(value);
}

export function isReferenceAuditPersonField(key: string): boolean {
  return key === "创建人" || key === "最后修改人";
}

export function isReferencePersonField(key: string): boolean {
  return isReferenceAuditPersonField(key) || key === "采购员";
}

export function isReferenceAuditTimeField(key: string): boolean {
  return key === "创建时间" || key === "最后修改时间";
}

export function referenceColumnFilterType(
  label: string,
  detected?: ReferenceFilterFieldType,
): ReferenceFilterFieldType {
  if (isDataWorkspaceDuplicateColumn(label) || isReferenceImageField(label) || detected === "image") return "image";
  if (detected === "number" || isReferenceNumericField(label)) return "number";
  if (isReferenceDateField(label) || isReferenceAuditTimeField(label) || detected === "date") return "date";
  if (isReferencePersonField(label) || detected === "select") return "select";
  return detected ?? "text";
}
