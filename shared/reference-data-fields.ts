import { parseDecimal, roundDecimal } from "./decimal.js";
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
  SUPPLIER_ROSTER_NAME_FIELD,
  SUPPLIER_ROSTER_PURCHASER_FIELD,
  SUPPLIER_ROSTER_TABLE,
} from "./reference-config.js";
import { isDataWorkspaceDuplicateColumn, isReferenceImageField, isReferenceNumericField } from "./reference-field-types.js";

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
  if (!name.trim() || isDataWorkspaceDuplicateColumn(name) || isReferenceFormulaField(name) || isReferenceImageField(name) || isReferenceInternalField(name) || isReferenceAuditField(name)) return false;
  if (category === SUPPLIER_ROSTER_TABLE && (name === "ID" || name === "供应商类型")) return false;
  if (name === "自动编号" || name === "本地版本" || name === "record_id") return false;
  if (isPearlUnitPriceReadOnly(category, name)) return false;
  if (category === "链条表" && (name === "单位工费(CNY)" || name === "单位工费")) return false;
  if (mode === "update" && name === referenceIdFieldFor(category)) return false;
  return true;
}

export function parseEditorFieldValue(name: string, raw: unknown): unknown {
  if (raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "boolean") return raw;
  const text = String(raw).trim();
  if (!text) return null;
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

export const FEISHU_BITABLE_FIELD_TYPE_NAMES: Record<number, string> = {
  1: "text",
  2: "number",
  3: "singleSelect",
  4: "multiSelect",
  5: "date",
  7: "checkbox",
  11: "user",
  13: "phone",
  15: "url",
  17: "attachment",
  18: "singleLink",
  19: "lookup",
  20: "formula",
  21: "duplexLink",
  22: "location",
  23: "groupChat",
  1001: "createdTime",
  1002: "modifiedTime",
  1003: "createdUser",
  1004: "modifiedUser",
  1005: "autoNumber",
};

const FEISHU_WRITE_SKIP_TYPES = new Set([
  "attachment",
  "lookup",
  "formula",
  "autoNumber",
  "createdTime",
  "modifiedTime",
  "createdUser",
  "modifiedUser",
  "user",
  "groupChat",
  "location",
  "singleLink",
  "duplexLink",
]);

export type FeishuWriteFieldSchema = Record<string, string>;

export function feishuFieldTypeName(type: number): string | null {
  return FEISHU_BITABLE_FIELD_TYPE_NAMES[type] ?? null;
}

export function isFeishuWriteSkippedFieldType(typeName: string): boolean {
  return FEISHU_WRITE_SKIP_TYPES.has(typeName);
}

export function feishuWriteFieldSchema(
  fields: Array<{ field_name?: unknown; type?: unknown }>,
): FeishuWriteFieldSchema {
  const schema: FeishuWriteFieldSchema = {};
  for (const field of fields) {
    if (typeof field.field_name !== "string" || !field.field_name.trim()) continue;
    if (typeof field.type !== "number" || !Number.isInteger(field.type)) continue;
    const typeName = feishuFieldTypeName(field.type);
    if (!typeName) continue;
    schema[field.field_name] = typeName;
  }
  return schema;
}

function feishuWriteFieldValue(name: string, value: unknown): unknown {
  if (isReferenceNumericField(name)) {
    if (value == null || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    return parseDecimal(typeof value === "string" ? value : scalarReferenceValue(value));
  }
  if (value == null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  const text = scalarReferenceValue(value);
  return text || null;
}

function supplierPurchaserUserValue(value: unknown): Array<{ id: string }> {
  const id = isObject(value) && typeof value.id === "string"
    ? value.id.trim()
    : Array.isArray(value) && isObject(value[0]) && typeof value[0].id === "string"
      ? value[0].id.trim()
      : scalarReferenceValue(value);
  if (!id) return [];
  if (!id.startsWith("on_")) throw new Error("reference_person_union_id_invalid");
  return [{ id }];
}

export function normalizeReferenceInboundFields(category: string, fields: Record<string, unknown>, fallbackPurchaser?: string): Record<string, unknown> {
  if (category !== SUPPLIER_ROSTER_TABLE) return fields;
  if (!scalarReferenceValue(fields[SUPPLIER_ROSTER_NAME_FIELD])) throw new Error("reference_supplier_name_required");
  const raw = fields[SUPPLIER_ROSTER_PURCHASER_FIELD];
  const emptyPerson = Array.isArray(raw) && raw.length === 0;
  const rawId = isObject(raw) && typeof raw.id === "string"
    ? raw.id.trim()
    : Array.isArray(raw) && isObject(raw[0]) && typeof raw[0].id === "string"
      ? raw[0].id.trim()
      : typeof raw === "string"
        ? raw.trim()
        : "";
  const id = emptyPerson ? "" : raw == null || raw === "" ? (fallbackPurchaser ?? "").trim() : rawId;
  if (id && !id.startsWith("on_")) throw new Error("reference_person_union_id_invalid");
  return {
    [SUPPLIER_ROSTER_NAME_FIELD]: scalarReferenceValue(fields[SUPPLIER_ROSTER_NAME_FIELD]),
    [SUPPLIER_ROSTER_PURCHASER_FIELD]: id,
  };
}

function coerceByFeishuType(typeName: string, value: unknown, category: string, name: string): unknown {
  if (typeName === "user" && category === SUPPLIER_ROSTER_TABLE && name === SUPPLIER_ROSTER_PURCHASER_FIELD) {
    return supplierPurchaserUserValue(value);
  }
  if (typeName === "number") {
    if (value == null || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    return parseDecimal(typeof value === "string" ? value : scalarReferenceValue(value));
  }
  if (typeName === "checkbox") {
    if (typeof value === "boolean") return value;
    const text = scalarReferenceValue(value).toLowerCase();
    if (!text || text === "false" || text === "否") return false;
    return text === "true" || text === "是" || Boolean(text);
  }
  if (typeName === "multiSelect") {
    if (value == null || value === "") return [];
    if (Array.isArray(value)) return value.map((item) => scalarReferenceValue(item)).filter(Boolean);
    const text = scalarReferenceValue(value);
    return text ? [text] : [];
  }
  if (typeName === "date") {
    if (value == null || value === "") return null;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    const parsed = Date.parse(scalarReferenceValue(value));
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  const text = typeof value === "string" ? value.trim() : scalarReferenceValue(value);
  return text || null;
}

function shouldSkipWriteField(name: string): boolean {
  return !name.trim()
    || isReferenceFormulaField(name)
    || isReferenceImageField(name)
    || isReferenceInternalField(name)
    || isReferenceAuditField(name)
    || name === "自动编号"
    || name === "本地版本"
    || name === "record_id";
}

export function toFeishuWriteFields(
  category: string,
  fields: Record<string, unknown>,
  schema?: FeishuWriteFieldSchema,
): Record<string, unknown> {
  const source = unfoldReferenceDisplayFields(category, fields);
  const written: Record<string, unknown> = {};
  if (schema) {
    const idField = referenceIdFieldFor(category);
    for (const [name, typeName] of Object.entries(schema)) {
      if (category === SUPPLIER_ROSTER_TABLE && (name === "ID" || name === "供应商类型")) continue;
      const supplierPurchaser = category === SUPPLIER_ROSTER_TABLE
        && name === SUPPLIER_ROSTER_PURCHASER_FIELD
        && typeName === "user";
      if (shouldSkipWriteField(name) || (isFeishuWriteSkippedFieldType(typeName) && !supplierPurchaser)) continue;
      if (!Object.prototype.hasOwnProperty.call(source, name) && name !== idField) continue;
      written[name] = coerceByFeishuType(typeName, source[name], category, name);
    }
    return written;
  }
  for (const [name, value] of Object.entries(source)) {
    if (!isReferenceWritableField(name, category, "create")) continue;
    written[name] = feishuWriteFieldValue(name, value);
  }
  return written;
}

export function toFeishuWriteFieldsWithBusinessId(
  category: string,
  fields: Record<string, unknown>,
  businessId?: string | null,
  schema?: FeishuWriteFieldSchema,
): Record<string, unknown> {
  const written = toFeishuWriteFields(category, fields, schema);
  const idField = referenceIdFieldFor(category);
  const id = (businessId ?? "").trim() || scalarReferenceValue(fields[idField]) || scalarReferenceValue(written[idField]);
  if (id && (category !== SUPPLIER_ROSTER_TABLE || schema?.[idField])) written[idField] = id;
  return written;
}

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
    const available = new Set(fieldNames)
    return [SUPPLIER_ROSTER_NAME_FIELD, SUPPLIER_ROSTER_PURCHASER_FIELD].filter((name) => available.has(name))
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
