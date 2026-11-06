import assert from "node:assert/strict";
import test from "node:test";
import { calculateQuoteCost, quoteRowAmount } from "../../shared/quote-calculation";
import { automaticSubtotal, cellValue, computedSubtotal, hasManualStoneWeightOverride } from "./quote-detail-calculations";
import { normalizeLoadedRow, referenceFieldValues } from "./quote-detail-reference-formatters";
import { referenceRowFromRecord } from "./quote-detail-reference";
import type { ReferenceTableRecord } from "./ReferenceTableModal";
import { planSelectionPaste, selectionGrid } from "./dataWorkspaceSelection";
import type { DataWorkspaceDisplayRow } from "./dataWorkspaceGroup";

function reference(weight: string, material = "莫桑", label = "石头重量(ct)"): ReferenceTableRecord {
  return {
    businessId: "ST-00629",
    fields: [
      { label: "石头材质", value: material },
      { label: "石头形状", value: "圆形尖底" },
      { label: "石头规格", value: "0.8mm" },
      { label: "单价(CNY)", value: "13" },
      { label, value: weight },
      { label: "损耗", value: "1.32" },
    ],
    images: [],
  };
}

for (const material of ["莫桑", "天然钻", "培育钻"]) {
  for (const weight of ["0.003", "0.005", "0.003125"]) {
    test(`${material} selection and saved round trip retain ${weight}ct in pricing`, () => {
      const row = referenceRowFromRecord(reference(weight, material), "石头明细", "S925");
      row.quantity = "35";
      row.fieldValues = { ...row.fieldValues, quantity: "35" };
      assert.equal(cellValue(row, "stoneWeight"), weight);
      const original = structuredClone(row);
      const expected = 13 * Number(weight) * 35 * 1.32;
      const saved = JSON.parse(JSON.stringify(row));
      const reopened = normalizeLoadedRow(saved, "S925");
      assert.equal(cellValue(reopened, "stoneWeight"), weight);
      assert.ok(Math.abs(quoteRowAmount(reopened, "S925") - expected) < 1e-10);
      assert.equal(Number(automaticSubtotal(reopened, "S925")), Number(expected.toFixed(2)));
      assert.equal(calculateQuoteCost("S925", {}, [reopened]).breakdown.石头成本, Number(expected.toFixed(2)));
      assert.deepEqual(row, original);
    });
  }
}

for (const label of ["石头重量(ct)", "石头重量", "重量"]) {
  test(`maps ${label} and loads an uninitialized snapshot without losing small weights`, () => {
    const record = reference("0.003125", "莫桑", label);
    assert.equal(referenceFieldValues(record).stoneWeight, "0.003125");
    const row = referenceRowFromRecord(record, "石头明细", "S925");
    row.fieldValues = { quantity: "35", unitPrice: "13" };
    const reopened = normalizeLoadedRow(row, "S925");
    assert.equal(cellValue(reopened, "stoneWeight"), "0.003125");
    assert.equal(automaticSubtotal(reopened, "S925"), "1.88");
  });
}

test("reselection loads the exact new weight while retaining quantity, id and note", () => {
  const existing = referenceRowFromRecord(reference("0.01"), "石头明细", "S925");
  existing.quantity = "35";
  existing.note = "保留备注";
  existing.fieldValues = { ...existing.fieldValues, quantity: "35", stoneWeight: "0.02" };
  const replacement = referenceRowFromRecord(reference("0.003"), "石头明细", "S925", existing);
  assert.equal(replacement.id, existing.id);
  assert.equal(replacement.note, existing.note);
  assert.equal(cellValue(replacement, "quantity"), "35");
  assert.equal(cellValue(replacement, "stoneWeight"), "0.003");
  assert.equal(automaticSubtotal(replacement, "S925"), "1.8");
});

test("keeps saved zero and manual weight and subtotal overrides without repairing historical rows", () => {
  const row = referenceRowFromRecord(reference("0.003"), "石头明细", "S925");
  for (const weight of ["0", "0.004125"]) {
    const reopened = normalizeLoadedRow({
      ...row, subtotal: "9.99", fieldValues: { ...row.fieldValues, stoneWeight: weight, subtotal: "9.99" },
    }, "S925");
    assert.equal(cellValue(reopened, "stoneWeight"), weight);
    assert.equal(computedSubtotal(reopened, "S925"), "9.99");
  }
});

test("manual stone weight hints compare full carat precision", () => {
  const row = referenceRowFromRecord(reference("0.003"), "石头明细", "S925");
  for (const weight of ["0.003", "0.003000"]) {
    assert.equal(hasManualStoneWeightOverride({ ...row, fieldValues: { ...row.fieldValues, stoneWeight: weight } }), false);
  }
  for (const weight of ["0", "0.004", "0.003125"]) {
    assert.equal(hasManualStoneWeightOverride({ ...row, fieldValues: { ...row.fieldValues, stoneWeight: weight } }), true);
  }
});

test("data workspace copies exact weights and distinguishes small changes when pasting", () => {
  const column = "石头重量(ct)";
  const rows: DataWorkspaceDisplayRow[] = [{
    kind: "record", recordIndex: 0, record: {
      id: "stone-small", businessId: "ST-00629", feishuRecordId: null,
      sourceVersion: 1, syncStatus: "synced", images: [], values: { [column]: "0.003" },
    },
  }];
  const range = { anchor: { recordId: "stone-small", column }, focus: { recordId: "stone-small", column } };
  assert.deepEqual(selectionGrid(rows, [column], range), [["0.003"]]);
  const paste = (value: string) => planSelectionPaste(
    rows, [column], range, [[value]], "石头表", "石头ID", [{ label: column, type: "number" }],
  );
  assert.deepEqual(paste("0.004")?.updates, [{ id: "stone-small", fields: { [column]: "0.004" } }]);
  assert.deepEqual(paste("0.003125")?.updates, [{ id: "stone-small", fields: { [column]: "0.003125" } }]);
  assert.deepEqual(paste("0")?.updates, [{ id: "stone-small", fields: { [column]: "0" } }]);
  assert.deepEqual(paste("0.003000")?.updates, []);
  assert.equal(paste("待确认")?.invalidCells, 1);
});
