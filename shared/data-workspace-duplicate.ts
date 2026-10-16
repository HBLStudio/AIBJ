import { referenceIdFieldFor } from "./reference-config.js";
import { isReferenceFormulaField, isReferenceInternalField } from "./reference-data-fields.js";
import {
  DATA_WORKSPACE_DUPLICATE_COLUMN,
  DATA_WORKSPACE_DUPLICATE_MARK,
  isDataWorkspaceDuplicateColumn,
  isReferenceImageField,
} from "./reference-field-types.js";

export {
  DATA_WORKSPACE_DUPLICATE_COLUMN,
  DATA_WORKSPACE_DUPLICATE_MARK,
  isDataWorkspaceDuplicateColumn,
} from "./reference-field-types.js";

export const DATA_WORKSPACE_DUPLICATE_KEY_LIMIT = 12;

export function isSafeDuplicateFieldName(name: string): boolean {
  const trimmed = name.trim();
  return Boolean(trimmed) && trimmed.length <= 80 && !/['\\\0;]|--|\/\*|\*\//.test(trimmed);
}

export function dataWorkspaceDuplicateEligibleColumns(columns: string[]): string[] {
  return columns.filter((column) => (
    Boolean(column)
    && !isDataWorkspaceDuplicateColumn(column)
    && !isReferenceImageField(column)
    && !isReferenceInternalField(column)
    && !isReferenceFormulaField(column)
    && isSafeDuplicateFieldName(column)
  ));
}

export function sanitizeDataWorkspaceDuplicateKeyFields(fields: string[], columns?: string[]): string[] {
  const allowed = columns ? new Set(dataWorkspaceDuplicateEligibleColumns(columns)) : null;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of fields) {
    const name = raw.trim();
    if (!name || !isSafeDuplicateFieldName(name)) continue;
    if (isDataWorkspaceDuplicateColumn(name) || isReferenceImageField(name) || isReferenceInternalField(name) || isReferenceFormulaField(name)) continue;
    if (allowed && !allowed.has(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    result.push(name);
    if (result.length >= DATA_WORKSPACE_DUPLICATE_KEY_LIMIT) break;
  }
  return result;
}

export function parseDuplicateKeyFields(value: unknown): string[] | null {
  if (value == null || value === "") return [];
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed) || parsed.length > DATA_WORKSPACE_DUPLICATE_KEY_LIMIT) return null;
  if (!parsed.every((item) => typeof item === "string")) return null;
  return sanitizeDataWorkspaceDuplicateKeyFields(parsed);
}

export function withDataWorkspaceDuplicateColumn(category: string, columns: string[]): string[] {
  const idField = referenceIdFieldFor(category);
  const rest = columns.filter((name) => name !== DATA_WORKSPACE_DUPLICATE_COLUMN);
  const idIndex = rest.indexOf(idField);
  if (idIndex < 0) return [DATA_WORKSPACE_DUPLICATE_COLUMN, ...rest];
  return [...rest.slice(0, idIndex + 1), DATA_WORKSPACE_DUPLICATE_COLUMN, ...rest.slice(idIndex + 1)];
}

export function applyDataWorkspaceDuplicateMarks<T extends { id: string; values: Record<string, string> }>(
  records: T[],
  duplicateIds: Iterable<string>,
): T[] {
  const marked = duplicateIds instanceof Set ? duplicateIds : new Set(duplicateIds);
  return records.map((record) => {
    const next = marked.has(record.id) ? DATA_WORKSPACE_DUPLICATE_MARK : "";
    if ((record.values[DATA_WORKSPACE_DUPLICATE_COLUMN] ?? "") === next) return record;
    return { ...record, values: { ...record.values, [DATA_WORKSPACE_DUPLICATE_COLUMN]: next } };
  });
}
