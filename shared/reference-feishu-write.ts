import { parseDecimal } from "./decimal.js";
import { referenceIdFieldFor, STONE_TABLE, SUPPLIER_ROSTER_TABLE, SUPPLIER_ROSTER_NAME_FIELD, SUPPLIER_ROSTER_PURCHASER_FIELD, SUPPLIER_ROSTER_LEAD_TIME_FIELD } from "./reference-config.js";
import { isStoneSpecificationDimensionField } from "./stone-specification.js";
import { isReferenceImageField, isReferenceNumericField } from "./reference-field-types.js";
import { isReferenceAuditField, isReferenceFormulaField, isReferenceInternalField, isReferenceWritableField, scalarReferenceValue, unfoldReferenceDisplayFields } from "./reference-data-fields.js";

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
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

export function normalizeReferenceInboundFields(category: string, fields: Record<string, unknown>): Record<string, unknown> {
  if (category !== SUPPLIER_ROSTER_TABLE) return fields;
  if (!scalarReferenceValue(fields[SUPPLIER_ROSTER_NAME_FIELD])) throw new Error("reference_supplier_name_required");
  const raw = fields[SUPPLIER_ROSTER_PURCHASER_FIELD];
  const id = isObject(raw) && typeof raw.id === "string"
    ? raw.id.trim()
    : Array.isArray(raw) && isObject(raw[0]) && typeof raw[0].id === "string"
      ? raw[0].id.trim()
      : typeof raw === "string"
        ? raw.trim()
        : "";
  if (id && !id.startsWith("on_")) throw new Error("reference_person_union_id_invalid");
  const leadTime = fields[SUPPLIER_ROSTER_LEAD_TIME_FIELD];
  const leadTimeText = scalarReferenceValue(leadTime);
  if (leadTimeText && (!/^\d+$/.test(leadTimeText) || Number(leadTimeText) < 1 || Number(leadTimeText) > 3650)) {
    throw new Error("reference_supplier_lead_time_invalid");
  }
  return {
    [SUPPLIER_ROSTER_NAME_FIELD]: scalarReferenceValue(fields[SUPPLIER_ROSTER_NAME_FIELD]),
    [SUPPLIER_ROSTER_PURCHASER_FIELD]: id,
    ...(Object.prototype.hasOwnProperty.call(fields, SUPPLIER_ROSTER_LEAD_TIME_FIELD)
      ? { [SUPPLIER_ROSTER_LEAD_TIME_FIELD]: leadTimeText ? Number(leadTimeText) : '' }
      : {}),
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
      if (category === STONE_TABLE && isStoneSpecificationDimensionField(name)) continue;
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

