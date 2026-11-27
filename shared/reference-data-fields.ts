import { parseDecimal, roundDecimal } from "./decimal.js";
import { EXCHANGE_RATE_CATEGORY, EXCHANGE_RATE_COLUMNS } from './exchange-rate-workspace.js';
import {
  canonicalReferenceColumnFor,
  isKnownReferenceTable,
  isPearlUnitPriceReadOnly,
  isReferenceDisplayAliasKey,
  referenceDisplayCanonicalKey,
  referenceDisplayFieldsForTable,
  referenceIdFieldFor,
  referenceStorageColumnFor,
  referenceStorageKey,
  referenceTableCanonicalColumnKeys,
  STONE_TABLE,
  SUPPLIER_ROSTER_CODE_FIELD,
  SUPPLIER_ROSTER_NAME_FIELD,
  SUPPLIER_ROSTER_LEAD_TIME_FIELD,
  SUPPLIER_ROSTER_PURCHASER_FIELD,
  SUPPLIER_ROSTER_TABLE,
} from "./reference-config.js";
import { isDataWorkspaceDuplicateColumn, isReferenceImageField, isReferenceNumericField } from "./reference-field-types.js";
import { isStoneSpecificationDimensionField } from "./stone-specification.js";

export const REFERENCE_FORMULA_FIELDS = new Set(["汇总", "分类汇总", "每颗单价", "每厘米单价"]);
export const REFERENCE_AUDIT_COLUMNS = ["创建人", "创建时间", "最后修改人", "最后修改时间"] as const;
const REFERENCE_INTERNAL_FIELDS = new Set(["SourceID", "序号"]);
const MAX_FIELD_KEYS = 200;
const MAX_FIELD_NAME = 80;
const MAX_FIELD_TEXT = 8_000;

export type ReferenceEditorMode = "create" | "update";
export type ReferenceFieldKind = "text" | "number" | "image" | "formula";

export type ReferenceEditorField = {
  name: string;
  kind: ReferenceFieldKind;
  readonly: boolean;
  value: string;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function referencePayloadFields(payload: unknown): Record<string, unknown> {
  if (!isObject(payload)) return {};
  if (isObject(payload.fields)) return payload.fields;
  return payload;
}

export function scalarReferenceValue(value: unknown, depth = 0): string {
  if (depth > 8 || value == null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map((item) => scalarReferenceValue(item, depth + 1)).find(Boolean) ?? "";
  if (isObject(value)) return scalarReferenceValue(value.text ?? value.name ?? value.value, depth + 1);
  return "";
}

export function isReferenceFormulaField(name: string): boolean {
  return REFERENCE_FORMULA_FIELDS.has(name);
}

export function isReferenceInternalField(name: string): boolean {
  return REFERENCE_INTERNAL_FIELDS.has(name) || name.toLowerCase() === "sourceid";
}

export function isReferenceAuditField(name: string): boolean {
  return (REFERENCE_AUDIT_COLUMNS as readonly string[]).includes(name);
}

export function withReferenceAuditColumns(columns: string[]): string[] {
  return [...columns.filter((name) => !isReferenceAuditField(name)), ...REFERENCE_AUDIT_COLUMNS];
}

export function businessIdFromReferenceFields(category: string, fields: Record<string, unknown>): string {
  const fromIdField = scalarReferenceValue(fields[referenceIdFieldFor(category)]);
  if (fromIdField) return fromIdField;
  const key = Object.keys(fields).find((name) => (
    !isReferenceInternalField(name)
    && (name.endsWith("ID") || name.toLowerCase().endsWith("id"))
  ));
  return key ? scalarReferenceValue(fields[key]) : "";
}

export function referenceFieldKind(name: string): ReferenceFieldKind {
  if (isReferenceFormulaField(name)) return "formula";
  if (isReferenceImageField(name)) return "image";
  if (isReferenceNumericField(name)) return "number";
  return "text";
}

export function isReferenceWritableField(name: string, category: string, mode: ReferenceEditorMode): boolean {
  if (category === STONE_TABLE && isStoneSpecificationDimensionField(name)) return false;
  if (category === EXCHANGE_RATE_CATEGORY) return mode === 'create' && EXCHANGE_RATE_COLUMNS.includes(name);
  if (!name.trim() || isDataWorkspaceDuplicateColumn(name) || isReferenceFormulaField(name) || isReferenceImageField(name) || isReferenceInternalField(name) || isReferenceAuditField(name)) return false;
  if (category === SUPPLIER_ROSTER_TABLE && (name === SUPPLIER_ROSTER_CODE_FIELD || name === "ID" || name === "供应商类型")) return false;
  if (name === "自动编号" || name === "本地版本" || name === "record_id") return false;
  if (isPearlUnitPriceReadOnly(category, name)) return false;
  if (category === "链条表" && (name === "单位工费(CNY)" || name === "单位工费")) return false;
  if (mode === "update" && name === referenceIdFieldFor(category)) return false;
  return true;
}

export function parseEditorFieldValue(name: string, raw: unknown): unknown {
  if (raw == null) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    if (name === SUPPLIER_ROSTER_LEAD_TIME_FIELD && (!Number.isInteger(raw) || raw < 1 || raw > 3650)) {
      throw new Error("reference_fields_invalid");
    }
    return raw;
  }
  if (typeof raw === "boolean") return raw;
  const text = String(raw).trim();
  if (!text) return null;
  if (name === SUPPLIER_ROSTER_LEAD_TIME_FIELD) {
    if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > 3650) throw new Error("reference_fields_invalid");
    return Number(text);
  }
  if (text.length > MAX_FIELD_TEXT) throw new Error("reference_fields_invalid");
  if (isReferenceNumericField(name)) {
    const parsed = parseDecimal(text);
    if (parsed == null) throw new Error("reference_fields_invalid");
    return parsed;
  }
  return text;
}

export function sanitizeEditorFields(input: unknown): Record<string, unknown> {
  if (!isObject(input)) throw new Error("reference_fields_invalid");
  const entries = Object.entries(input);
  if (entries.length > MAX_FIELD_KEYS) throw new Error("reference_fields_invalid");
  const fields: Record<string, unknown> = {};
  for (const [name, value] of entries) {
    const key = name.trim();
    if (!key || key.length > MAX_FIELD_NAME) throw new Error("reference_fields_invalid");
    fields[key] = parseEditorFieldValue(key, value);
  }
  return fields;
}

function derivedChainUnitFee(fields: Record<string, unknown>): number {
  const material = scalarReferenceValue(fields["金属材质"]);
  if (material === "S925") {
    const weight = parseDecimal(scalarReferenceValue(fields["单位重量(g)"] ?? fields["单位重量"]));
    const feePerGram = parseDecimal(scalarReferenceValue(fields["一克工费(CNY)"]));
    if (weight == null || feePerGram == null) return 0;
    return roundDecimal(weight * feePerGram);
  }
  if (material === "铜") {
    const meterPrice = parseDecimal(scalarReferenceValue(fields["一米单价"]));
    const shortLength = parseDecimal(scalarReferenceValue(fields["不足米长度(cm)"] ?? fields["不足米长度"]));
    const divisor = shortLength == null ? 100 : shortLength;
    if (meterPrice == null || divisor === 0) return 0;
    return roundDecimal((meterPrice / divisor) * 100);
  }
  return 0;
}

export function applyDerivedReferenceFields(category: string, fields: Record<string, unknown>): Record<string, unknown> {
  if (category === SUPPLIER_ROSTER_TABLE) {
    const name = scalarReferenceValue(fields[SUPPLIER_ROSTER_NAME_FIELD]);
    return {
      ...fields,
      [SUPPLIER_ROSTER_LEAD_TIME_FIELD]: String(supplierLeadTimeDays(name, fields[SUPPLIER_ROSTER_LEAD_TIME_FIELD])),
    };
  }
  if (category === "链条表") {
    return { ...fields, "单位工费(CNY)": derivedChainUnitFee(fields) };
  }
  if (category !== "珍珠费表") return fields;
  const price = parseDecimal(scalarReferenceValue(fields["单价"] ?? fields["整条单价"]));
  const count = parseDecimal(scalarReferenceValue(fields["整条粒数"]));
  const length = parseDecimal(scalarReferenceValue(fields["整条长度/CM"]));
  return {
    ...fields,
    每颗单价: price != null && count != null && count !== 0 ? roundDecimal((price / count) * 1.15) : 0,
    每厘米单价: price != null && length != null && length !== 0 ? roundDecimal((price / length) * 1.15) : 0,
  };
}

export function defaultSupplierLeadTimeDays(supplierName: string): number {
  const normalizedName = supplierName.trim();
  if (normalizedName === "佳思不锈钢") return 10;
  if (normalizedName === "军盛白银") return 25;
  return 20;
}

export function supplierLeadTimeDays(supplierName: string, configuredValue: unknown): number {
  const text = scalarReferenceValue(configuredValue);
  if (/^\d+$/.test(text)) {
    const days = Number(text);
    if (Number.isInteger(days) && days >= 1 && days <= 3650) return days;
  }
  return defaultSupplierLeadTimeDays(supplierName);
}

export function preserveSupplierLeadTimeField(
  inboundFields: Record<string, unknown>,
  localFields: Record<string, unknown>,
): Record<string, unknown> {
  if (scalarReferenceValue(inboundFields[SUPPLIER_ROSTER_LEAD_TIME_FIELD])
    || !Object.prototype.hasOwnProperty.call(localFields, SUPPLIER_ROSTER_LEAD_TIME_FIELD)) return inboundFields;
  return { ...inboundFields, [SUPPLIER_ROSTER_LEAD_TIME_FIELD]: localFields[SUPPLIER_ROSTER_LEAD_TIME_FIELD] };
}

export { FEISHU_BITABLE_FIELD_TYPE_NAMES, feishuFieldTypeName, isFeishuWriteSkippedFieldType, feishuWriteFieldSchema, normalizeReferenceInboundFields, toFeishuWriteFields, toFeishuWriteFieldsWithBusinessId } from "./reference-feishu-write.js";
export type { FeishuWriteFieldSchema } from "./reference-feishu-write.js";

export function remoteReferenceBusinessId(category: string, fields?: Record<string, unknown>) {
  return scalarReferenceValue(fields?.[referenceIdFieldFor(category)]);
}

export function remoteBusinessIdNeedsWrite(category: string, businessId?: string | null, remoteFields?: Record<string, unknown>) {
  if (category === SUPPLIER_ROSTER_TABLE) return false;
  const expected = (businessId ?? "").trim();
  if (!expected) return false;
  return remoteReferenceBusinessId(category, remoteFields) !== expected;
}

export function preserveLocalReferenceImageFields(
  localFields: Record<string, unknown>,
  remoteFields: Record<string, unknown>,
): Record<string, unknown> {
  const merged = { ...remoteFields };
  for (const name of Object.keys(merged)) {
    if (isReferenceImageField(name)) delete merged[name];
  }
  for (const [name, value] of Object.entries(localFields)) {
    if (isReferenceImageField(name)) merged[name] = value;
  }
  return merged;
}

export function mergeInboundReferenceFields(
  category: string,
  localFields: Record<string, unknown>,
  remoteFields: Record<string, unknown>,
): Record<string, unknown> {
  const merged = { ...remoteFields };
  for (const [name, value] of Object.entries(localFields)) {
    if (isReferenceWritableField(name, category, "update") || name === referenceIdFieldFor(category)) {
      merged[name] = value;
    }
  }
  return preserveLocalReferenceImageFields(localFields, merged);
}

export function foldReferenceAliasValues(
  category: string,
  values: Record<string, string>,
): Record<string, string> {
  const next = { ...values };
  for (const field of referenceDisplayFieldsForTable(category)) {
    const canonical = referenceDisplayCanonicalKey(field);
    if (!next[canonical]?.trim()) {
      for (const key of field.keys) {
        if (key === canonical) continue;
        const alias = next[key];
        if (alias?.trim()) {
          next[canonical] = alias;
          break;
        }
      }
    }
    for (const key of field.keys) {
      if (key !== canonical) delete next[key];
    }
  }
  return next;
}

export function unfoldReferenceDisplayFields(
  category: string,
  fields: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...fields };
  for (const field of referenceDisplayFieldsForTable(category)) {
    const storage = referenceStorageKey(field);
    const canonical = referenceDisplayCanonicalKey(field);
    if (Object.prototype.hasOwnProperty.call(next, canonical) && canonical !== storage) {
      next[storage] = next[canonical];
    } else if (!Object.prototype.hasOwnProperty.call(next, storage)) {
      for (const key of field.keys) {
        if (key === storage) continue;
        if (Object.prototype.hasOwnProperty.call(next, key)) {
          next[storage] = next[key];
          break;
        }
      }
    }
    for (const key of field.keys) {
      if (key !== storage) delete next[key];
    }
  }
  return next;
}

function payloadValueForDisplay(category: string, fields: Record<string, unknown>, name: string): unknown {
  const storage = referenceStorageColumnFor(category, name);
  if (storage && Object.prototype.hasOwnProperty.call(fields, storage)) return fields[storage];
  if (Object.prototype.hasOwnProperty.call(fields, name)) return fields[name];
  return undefined;
}

export function orderedReferenceColumns(category: string, fieldNames: Iterable<string>): string[] {
  if (category === SUPPLIER_ROSTER_TABLE) {
    return [SUPPLIER_ROSTER_CODE_FIELD, SUPPLIER_ROSTER_NAME_FIELD, SUPPLIER_ROSTER_PURCHASER_FIELD, SUPPLIER_ROSTER_LEAD_TIME_FIELD]
  }
  const idField = referenceIdFieldFor(category);
  const preferred = referenceTableCanonicalColumnKeys(category);
  const available = new Set<string>();
  for (const name of fieldNames) {
    if (!name) continue;
    available.add(name);
    const canonical = canonicalReferenceColumnFor(category, name);
    if (canonical) available.add(canonical);
  }
  const ordered: string[] = [];
  const add = (name: string) => {
    if (!available.has(name) || ordered.includes(name) || isReferenceFormulaField(name)) return;
    if (name !== idField && isReferenceInternalField(name)) return;
    ordered.push(name);
  };
  add(idField);
  for (const name of preferred) add(name);
  for (const name of fieldNames) {
    if (isReferenceDisplayAliasKey(category, name)) continue;
    add(name);
  }
  return ordered;
}

export function mergeWritebackReferenceFields(
  _category: string,
  localFields: Record<string, unknown>,
  remoteFields: Record<string, unknown>,
): Record<string, unknown> {
  const merged = { ...localFields };
  for (const [name, value] of Object.entries(remoteFields)) {
    if (isReferenceFormulaField(name)) merged[name] = value;
  }
  return merged;
}

export function editorFieldsFor(
  category: string,
  payload: unknown,
  mode: ReferenceEditorMode,
  extraNames: Iterable<string> = [],
): ReferenceEditorField[] {
  const fields = referencePayloadFields(payload);
  const names = orderedReferenceColumns(category, [...Object.keys(fields), ...extraNames, referenceIdFieldFor(category)]);
  const formulaNames: string[] = [];
  for (const name of [...Object.keys(fields), ...extraNames]) {
    if (isReferenceFormulaField(name) && !formulaNames.includes(name)) formulaNames.push(name);
  }
  return [...names, ...formulaNames].map((name) => ({
    name,
    kind: referenceFieldKind(name),
    readonly: !isReferenceWritableField(name, category, mode),
    value: isReferenceImageField(name) ? "" : scalarReferenceValue(payloadValueForDisplay(category, fields, name)),
  }));
}

export function assertKnownReferenceTable(category: string) {
  if (!isKnownReferenceTable(category)) throw new Error("reference_table_unknown");
}
