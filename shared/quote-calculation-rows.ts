export type QuoteCalculationRow = {
  groupKey: string;
  id?: string;
  sourceType?: string;
  referenceBusinessId?: string;
  referenceCategory?: string;
  imageUrl?: string;
  note?: string;
  unitPrice?: string;
  quantity?: string;
  subtotal?: string;
  fieldValues?: Record<string, string | undefined>;
  auxiliaryInfo?: string;
  referenceSnapshot?: { sourceVersion?: number; fields?: Record<string, unknown> };
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizedText(value: unknown) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

export function normalizeQuoteCalculationRows(value: unknown): QuoteCalculationRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isObject(item)) return [];
    const groupKey = normalizedText(item.groupKey);
    if (!groupKey) return [];
    const row: QuoteCalculationRow = { groupKey };
    for (const key of ['unitPrice', 'quantity', 'subtotal', 'auxiliaryInfo'] as const) {
      const text = normalizedText(item[key]);
      if (text !== undefined) row[key] = text;
    }
    // Historical calculations are also used to rebuild editable detail rows.
    // Dropping identity here silently turns catalog rows into custom rows.
    for (const key of ['id', 'referenceBusinessId', 'referenceCategory', 'imageUrl', 'note'] as const) {
      if (typeof item[key] === 'string') row[key] = item[key].trim();
    }
    if (item.sourceType === 'reference' || item.sourceType === 'custom') row.sourceType = item.sourceType;
    if (isObject(item.fieldValues)) {
      const fieldValues: Record<string, string> = {};
      for (const [key, value] of Object.entries(item.fieldValues)) {
        const text = normalizedText(value);
        if (text !== undefined) fieldValues[key] = text;
      }
      if (Object.keys(fieldValues).length) row.fieldValues = fieldValues;
    }
    if (isObject(item.referenceSnapshot) && isObject(item.referenceSnapshot.fields)) {
      row.referenceSnapshot = { fields: item.referenceSnapshot.fields };
      const sourceVersion = Number(item.referenceSnapshot.sourceVersion);
      if (Number.isSafeInteger(sourceVersion) && sourceVersion > 0) row.referenceSnapshot.sourceVersion = sourceVersion;
    }
    return [row];
  });
}
