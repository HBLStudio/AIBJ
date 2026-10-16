import { personnelRoleByCode } from "./roles.js";
import {
  isReferenceAuditField,
  isReferenceFormulaField,
  isReferenceInternalField,
  referencePayloadFields,
  scalarReferenceValue,
} from "./reference-data-fields.js";
import {
  formatReferenceFieldValue,
  isDataWorkspaceDuplicateColumn,
  isReferenceImageField,
} from "./reference-field-types.js";

export const REFERENCE_CHANGE_ACTIONS = [
  "reference.create",
  "reference.update",
  "reference.delete",
  "reference.images.update",
] as const;

export type ReferenceChangeAction = (typeof REFERENCE_CHANGE_ACTIONS)[number];

export const REFERENCE_CHANGE_ACTION_LABELS: Record<ReferenceChangeAction, string> = {
  "reference.create": "新增",
  "reference.update": "修改",
  "reference.delete": "删除",
  "reference.images.update": "更新图片",
};

export const REFERENCE_CHANGE_FIELD_LIMIT = 40;

export type ReferenceFieldChange = {
  field: string;
  before: string;
  after: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function isReferenceChangeAction(action: string): action is ReferenceChangeAction {
  return (REFERENCE_CHANGE_ACTIONS as readonly string[]).includes(action);
}

export function referenceChangeActionLabel(action: string) {
  return isReferenceChangeAction(action) ? REFERENCE_CHANGE_ACTION_LABELS[action] : "修改";
}

export function referenceChangeActorNote(actingAsRole: string | null | undefined) {
  const code = actingAsRole?.trim();
  if (!code) return null;
  const role = personnelRoleByCode(code);
  return role ? `模拟${role.name}` : `模拟${code}`;
}

export function shouldSkipReferenceChangeField(name: string) {
  return !name.trim()
    || isReferenceFormulaField(name)
    || isReferenceInternalField(name)
    || isReferenceAuditField(name)
    || isDataWorkspaceDuplicateColumn(name)
    || name === "本地版本"
    || name === "record_id";
}

function imageIdentity(value: unknown) {
  if (!isRecord(value)) return "";
  for (const key of ["asset_id", "file_token", "fileToken", "attachmentToken", "token"] as const) {
    const raw = value[key];
    if (typeof raw === "string" && raw.trim()) return raw.trim();
  }
  return typeof value.name === "string" ? value.name.trim() : "";
}

function imageItems(value: unknown) {
  if (Array.isArray(value)) return value.filter(isRecord);
  return isRecord(value) ? [value] : [];
}

export function referenceChangeImageText(value: unknown) {
  const count = imageItems(value).map(imageIdentity).filter(Boolean).length;
  return count > 0 ? `${count}张` : "";
}

function imageIdentityKey(value: unknown) {
  return imageItems(value).map(imageIdentity).filter(Boolean).join("\0");
}

export function referenceChangeFieldText(field: string, value: unknown) {
  if (isReferenceImageField(field)) return referenceChangeImageText(value);
  return formatReferenceFieldValue(field, scalarReferenceValue(value));
}

function orderedFieldNames(beforeFields: Record<string, unknown>, afterFields: Record<string, unknown>) {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const name of [...Object.keys(afterFields), ...Object.keys(beforeFields)]) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

export function diffReferenceChangeFields(
  action: string,
  beforeValue: unknown,
  afterValue: unknown,
): ReferenceFieldChange[] {
  if (action === "reference.delete") return [];
  const beforeFields = referencePayloadFields(beforeValue);
  const afterFields = referencePayloadFields(afterValue);
  const changes: ReferenceFieldChange[] = [];
  for (const field of orderedFieldNames(beforeFields, afterFields)) {
    if (shouldSkipReferenceChangeField(field)) continue;
    if (isReferenceImageField(field) && imageIdentityKey(beforeFields[field]) === imageIdentityKey(afterFields[field])) {
      continue;
    }
    const before = referenceChangeFieldText(field, beforeFields[field]);
    const after = referenceChangeFieldText(field, afterFields[field]);
    if (before === after) continue;
    if (action === "reference.create" && !after) continue;
    changes.push({ field, before, after });
    if (changes.length >= REFERENCE_CHANGE_FIELD_LIMIT) break;
  }
  return changes;
}
