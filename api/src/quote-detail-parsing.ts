import { EDITABLE_GROUPS, type QuoteDetailRow } from "./quote-detail-rows.js";
import { normalizeReferenceSnapshot } from "./reference-snapshot.js";


export function stringValue(value: unknown, maxLength = 2000) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}


export function storedStringValue(value: unknown, maxLength = 2000) {
  if (typeof value === "string") return value.trim().slice(0, maxLength);
  return typeof value === "number" && Number.isFinite(value) ? String(value).slice(0, maxLength) : "";
}


export function storedFieldValues(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 30).flatMap(([key, item]) => {
    const normalized = storedStringValue(item, 200);
    return normalized ? [[key.slice(0, 60), normalized]] : [];
  }));
}


export function numericValue(value: unknown) {
  if (value == null || value === "") return "";
  const normalized = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(normalized))
    throw new Error("detail_numeric_invalid");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed > 1_000_000_000)
    throw new Error("detail_numeric_invalid");
  return normalized.slice(0, 40);
}


export function fieldValues(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .slice(0, 30)
      .flatMap(([key, item]) => {
        const name = stringValue(key, 60);
        const content = stringValue(item, 200);
        return name && content ? [[name, content]] : [];
      }),
  );
}


export function parseRows(
  value: unknown,
): Array<Omit<QuoteDetailRow, "referenceSnapshot">> {
  if (!Array.isArray(value) || value.length > 200)
    throw new Error("detail_rows_invalid");
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new Error("detail_row_invalid");
    const row = item as Record<string, unknown>;
    const groupKey = stringValue(row.groupKey, 40);
    if (!EDITABLE_GROUPS.has(groupKey))
      throw new Error("detail_group_not_editable");
    const sourceType =
      row.sourceType === "reference"
        ? "reference"
        : row.sourceType === "custom"
          ? "custom"
          : null;
    if (!sourceType) throw new Error("detail_source_type_invalid");
    const id = stringValue(row.id, 100) || crypto.randomUUID();
    const referenceBusinessId = stringValue(row.referenceBusinessId, 200);
    if (sourceType === "reference" && !referenceBusinessId)
      throw new Error("detail_reference_required");
    return {
      id,
      groupKey,
      sourceType,
      ...(referenceBusinessId ? { referenceBusinessId } : {}),
      ...(stringValue(row.referenceCategory, 100)
        ? { referenceCategory: stringValue(row.referenceCategory, 100) }
        : {}),
      ...(Object.keys(fieldValues(row.fieldValues)).length
        ? { fieldValues: fieldValues(row.fieldValues) }
        : {}),
      auxiliaryInfo: stringValue(row.auxiliaryInfo),
      ...(stringValue(row.imageUrl, 1000)
        ? { imageUrl: stringValue(row.imageUrl, 1000) }
        : {}),
      unitPrice: numericValue(row.unitPrice),
      quantity: numericValue(row.quantity),
      subtotal: numericValue(row.subtotal),
      note: stringValue(row.note),
    };
  });
}


export function normalizeStoredDetailRows(value: unknown): QuoteDetailRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const groupKey = stringValue(row.groupKey, 40);
    if (!EDITABLE_GROUPS.has(groupKey)) return [];
    const referenceBusinessId = stringValue(row.referenceBusinessId, 200);
    const sourceType = row.sourceType === "reference" || row.sourceType === "custom"
      ? row.sourceType
      : referenceBusinessId ? "reference" : "custom";
    if (sourceType === "reference" && !referenceBusinessId) return [];
    const snapshot = normalizeReferenceSnapshot(row.referenceSnapshot);
    return [{
      id: stringValue(row.id, 100) || crypto.randomUUID(),
      groupKey,
      sourceType,
      ...(referenceBusinessId ? { referenceBusinessId } : {}),
      ...(stringValue(row.referenceCategory, 100) ? { referenceCategory: stringValue(row.referenceCategory, 100) } : {}),
      ...(Object.keys(storedFieldValues(row.fieldValues)).length ? { fieldValues: storedFieldValues(row.fieldValues) } : {}),
      auxiliaryInfo: storedStringValue(row.auxiliaryInfo),
      ...(storedStringValue(row.imageUrl, 1000) ? { imageUrl: storedStringValue(row.imageUrl, 1000) } : {}),
      unitPrice: storedStringValue(row.unitPrice, 40),
      quantity: storedStringValue(row.quantity, 40),
      subtotal: storedStringValue(row.subtotal, 40),
      note: storedStringValue(row.note),
      ...(snapshot ? { referenceSnapshot: snapshot } : {}),
    }];
  });
}
