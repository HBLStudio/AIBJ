import assert from "node:assert/strict";
import test from "node:test";
import type { ReferenceTableRecord } from "./ReferenceTableModal";
import {
  confirmReferenceRowSelection,
  handleReferencePickerRowClick,
  handleReferencePickerRowDoubleClick,
  selectedReferenceRecords,
  togglePageReferenceSelection,
  toggleReferenceSelection,
} from "./referencePickerSelection";

function record(businessId: string): ReferenceTableRecord {
  return { businessId, fields: [{ label: "名称", value: businessId }], images: [] };
}

test("toggles a reference record in and out of the selection", () => {
  const first = record("ST-1");
  const selected = toggleReferenceSelection(new Map(), first);
  assert.deepEqual(selectedReferenceRecords(selected).map((item) => item.businessId), ["ST-1"]);
  assert.deepEqual(selectedReferenceRecords(toggleReferenceSelection(selected, first)), []);
});

test("selects the current page without dropping off-page records", () => {
  const kept = record("ST-0");
  const page = [record("ST-1"), record("ST-2")];
  const selected = togglePageReferenceSelection(new Map([[kept.businessId, kept]]), page);
  assert.deepEqual(selectedReferenceRecords(selected).map((item) => item.businessId), ["ST-0", "ST-1", "ST-2"]);
  assert.deepEqual(
    selectedReferenceRecords(togglePageReferenceSelection(selected, page)).map((item) => item.businessId),
    ["ST-0"],
  );
});

test("keeps selection order when confirming multiple records", () => {
  const first = record("ST-1");
  const second = record("ST-2");
  const selected = toggleReferenceSelection(toggleReferenceSelection(new Map(), second), first);
  assert.deepEqual(selectedReferenceRecords(selected).map((item) => item.businessId), ["ST-2", "ST-1"]);
});

test("double-click confirm keeps already selected records and includes the clicked row", () => {
  const kept = record("ST-1");
  const clicked = record("ST-2");
  assert.deepEqual(
    confirmReferenceRowSelection(new Map([[kept.businessId, kept]]), clicked).map((item) => item.businessId),
    ["ST-1", "ST-2"],
  );
  assert.deepEqual(
    confirmReferenceRowSelection(new Map([[clicked.businessId, clicked]]), clicked).map((item) => item.businessId),
    ["ST-2"],
  );
});

test("multi-select click toggles once and ignores the second click of a double-click", () => {
  let toggled = 0;
  let confirmed = 0;
  const handlers = { onToggle: () => { toggled += 1 }, onConfirm: () => { confirmed += 1 } };
  handleReferencePickerRowClick({ detail: 1 }, handlers, true);
  handleReferencePickerRowClick({ detail: 2 }, handlers, true);
  assert.equal(toggled, 1);
  assert.equal(confirmed, 0);
  handleReferencePickerRowClick({ detail: 1 }, handlers, false);
  assert.equal(confirmed, 1);
});

test("double-click confirms only in multi-select", () => {
  let confirmed = 0;
  handleReferencePickerRowDoubleClick(false, () => { confirmed += 1 });
  assert.equal(confirmed, 0);
  handleReferencePickerRowDoubleClick(true, () => { confirmed += 1 });
  assert.equal(confirmed, 1);
});
