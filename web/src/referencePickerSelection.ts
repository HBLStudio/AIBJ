import type { ReferenceTableRecord } from "./ReferenceTableModal";

export function toggleReferenceSelection(
  selected: ReadonlyMap<string, ReferenceTableRecord>,
  record: ReferenceTableRecord,
): Map<string, ReferenceTableRecord> {
  const next = new Map(selected);
  if (next.has(record.businessId)) next.delete(record.businessId);
  else next.set(record.businessId, record);
  return next;
}

export function togglePageReferenceSelection(
  selected: ReadonlyMap<string, ReferenceTableRecord>,
  records: readonly ReferenceTableRecord[],
): Map<string, ReferenceTableRecord> {
  const next = new Map(selected);
  const allSelected = records.length > 0 && records.every((record) => next.has(record.businessId));
  if (allSelected) {
    for (const record of records) next.delete(record.businessId);
  } else {
    for (const record of records) {
      if (!next.has(record.businessId)) next.set(record.businessId, record);
    }
  }
  return next;
}

export function selectedReferenceRecords(selected: ReadonlyMap<string, ReferenceTableRecord>): ReferenceTableRecord[] {
  return [...selected.values()];
}

export function ensureReferenceSelected(
  selected: ReadonlyMap<string, ReferenceTableRecord>,
  record: ReferenceTableRecord,
): Map<string, ReferenceTableRecord> {
  if (selected.has(record.businessId)) return new Map(selected);
  const next = new Map(selected);
  next.set(record.businessId, record);
  return next;
}

export function confirmReferenceRowSelection(
  selected: ReadonlyMap<string, ReferenceTableRecord>,
  record: ReferenceTableRecord,
): ReferenceTableRecord[] {
  return selectedReferenceRecords(ensureReferenceSelected(selected, record));
}

export function handleReferencePickerRowClick(
  event: { detail?: number },
  handlers: { onToggle: () => void; onConfirm: () => void },
  multiSelect: boolean,
) {
  if (!multiSelect) {
    handlers.onConfirm();
    return;
  }
  if ((event.detail ?? 1) > 1) return;
  handlers.onToggle();
}

export function handleReferencePickerRowDoubleClick(
  multiSelect: boolean,
  onConfirm: () => void,
) {
  if (!multiSelect) return;
  onConfirm();
}
