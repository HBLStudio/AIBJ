import assert from "node:assert/strict";
import test from "node:test";
import type { ReferenceTableRecord } from "./ReferenceTableModal";
import { CATEGORIES, type DetailRow, type GroupKey } from "./quote-detail-model";
import { cellValue, computedSubtotal } from "./quote-detail-calculations";
import { applyReferencePickerSelection, normalizeLoadedRow, referenceRowFromRecord } from "./quote-detail-reference";

const replacement: ReferenceTableRecord = {
  businessId: "ST-new",
  fields: [
    { label: "石头材质", value: "锆石" },
    { label: "石头规格", value: "1.5mm" },
    { label: "单价(CNY)", value: "0.14" },
  ],
  images: [],
};

function stoneRow(overrides: Partial<DetailRow> = {}): DetailRow {
  return {
    id: "stone-existing",
    groupKey: "石头明细",
    sourceType: "reference",
    referenceBusinessId: "ST-old",
    auxiliaryInfo: "石头材质：锆石；石头规格：1.3mm",
    unitPrice: "0.12",
    quantity: "38",
    subtotal: "99",
    note: "保留原备注",
    fieldValues: { quantity: "38", unitPrice: "0.12", subtotal: "99" },
    ...overrides,
  };
}

for (const quantity of ["38", "0", "2.5", ""]) {
  test(`stone replacement retains the displayed quantity ${JSON.stringify(quantity)}`, () => {
    const existing = stoneRow({ quantity: "1", fieldValues: { quantity, unitPrice: "0.12", subtotal: "99" } });
    const original = structuredClone(existing);
    const row = referenceRowFromRecord(replacement, "石头明细", "S925", existing);

    assert.equal(row.quantity, quantity);
    assert.equal(row.fieldValues?.quantity, quantity);
    assert.equal(cellValue(row, "quantity"), quantity);
    assert.equal(row.id, existing.id);
    assert.equal(row.note, existing.note);
    assert.equal(row.referenceBusinessId, "ST-new");
    assert.equal(row.unitPrice, "0.14");
    assert.equal(row.subtotal, "");
    assert.equal(row.fieldValues?.subtotal, undefined);
    assert.deepEqual(existing, original);
    if (quantity !== "") {
      assert.equal(computedSubtotal(row, "S925"), quantity === "38" ? "5.32" : quantity === "0" ? "0" : "0.35");
      assert.equal(cellValue(normalizeLoadedRow(row, "S925"), "quantity"), quantity);
    }
  });
}

test("stone replacement retains a quantity stored only on the row", () => {
  const row = referenceRowFromRecord(replacement, "石头明细", "S925", stoneRow({ fieldValues: undefined }));
  assert.equal(row.quantity, "38");
  assert.equal(row.fieldValues?.quantity, "38");
  assert.equal(computedSubtotal(row, "S925"), "5.32");
});

test("stone replacement retains the displayed legacy quantity alias", () => {
  const existing = stoneRow({ quantity: "", fieldValues: { 数量: "38" } });
  const row = referenceRowFromRecord(replacement, "石头明细", "S925", existing);
  assert.equal(row.fieldValues?.quantity, "38");
  assert.equal(cellValue(row, "quantity"), cellValue(existing, "quantity"));
});

test("stone replacement retains quantity while loading the new diamond weight and price", () => {
  const diamond = {
    ...replacement,
    fields: [
      { label: "石头材质", value: "培育钻" },
      { label: "单价(CNY)", value: "500" },
      { label: "石头重量(ct)", value: "0.3" },
    ],
  };
  const row = referenceRowFromRecord(diamond, "石头明细", "S925", stoneRow());
  assert.equal(cellValue(row, "quantity"), "38");
  assert.equal(row.fieldValues?.stoneWeight, "0.3");
  assert.equal(row.fieldValues?.unit, "ct");
  assert.equal(computedSubtotal(row, "S925"), "5700");
});

test("reference selection replaces only the chosen stone row and preserves its latest draft quantity", () => {
  const unchanged = stoneRow({ id: "other-stone" });
  const current = [stoneRow({ fieldValues: { quantity: "57" } }), unchanged];
  const next = applyReferencePickerSelection(current, [replacement], "石头明细", "S925", "stone-existing");
  assert.equal(next.length, 2);
  assert.equal(cellValue(next[0]!, "quantity"), "57");
  assert.equal(next[1], unchanged);
  assert.equal(applyReferencePickerSelection(current, [], "石头明细", "S925", "stone-existing"), current);
  assert.equal(applyReferencePickerSelection(current, [replacement], "石头明细", "S925", "missing"), current);
});

test("new stone rows keep their default quantity", () => {
  const row = referenceRowFromRecord(replacement, "石头明细", "S925");
  assert.equal(cellValue(row, "quantity"), "1");
});

for (const groupKey of Object.keys(CATEGORIES) as GroupKey[]) {
  for (const quantity of ["38", "0", "2.5", ""]) {
    test(`${groupKey} replacement retains quantity ${JSON.stringify(quantity)}`, () => {
      const existing = stoneRow({ groupKey, fieldValues: { quantity }, quantity: "1" });
      const row = referenceRowFromRecord(replacement, groupKey, "S925", existing);
      assert.equal(row.quantity, quantity);
      assert.equal(row.fieldValues?.quantity, quantity);
      assert.equal(cellValue(row, "quantity"), quantity);
      assert.equal(row.id, existing.id);
      assert.equal(row.note, existing.note);
      assert.equal(row.subtotal, "");
    });
  }
  test(`${groupKey} new rows keep their existing quantity default`, () => {
    const row = referenceRowFromRecord(replacement, groupKey, "S925");
    assert.equal(cellValue(row, "quantity"), ["链条明细", "镶工费"].includes(groupKey) ? "" : "1");
  });
}

const pearlReference: ReferenceTableRecord = {
  businessId: "pearl-new",
  fields: [
    { label: "新库存SKU", value: "P-new" },
    { label: "每颗单价", value: "2" },
    { label: "每厘米单价", value: "3" },
  ],
  images: [],
};

for (const unit of ["颗", "厘米"]) {
  test(`pearl replacement preserves ${unit} quantity, length and price unit`, () => {
    const row = referenceRowFromRecord(pearlReference, "珍珠费", "S925", stoneRow({
      groupKey: "珍珠费", fieldValues: { quantity: "38", length: "12.5", unit },
    }));
    assert.equal(cellValue(row, "quantity"), "38");
    assert.equal(cellValue(row, "length"), "12.5");
    assert.equal(cellValue(row, "unit"), unit);
    assert.equal(cellValue(row, "unitPrice"), unit === "颗" ? "2" : "3");
    assert.equal(computedSubtotal(row, "S925"), unit === "颗" ? "76" : "37.5");
  });
}

const chainReference: ReferenceTableRecord = {
  businessId: "chain-new",
  fields: [
    { label: "链条名称", value: "新链条" },
    { label: "单位", value: "m" },
    { label: "单位重量(g)", value: "10" },
    { label: "单位工费(CNY)", value: "20" },
  ],
  images: [],
};

for (const unit of ["cm", "inch"]) {
  test(`chain replacement preserves wearing length and ${unit} unit`, () => {
    const row = referenceRowFromRecord(chainReference, "链条明细", "S925", stoneRow({
      groupKey: "链条明细", quantity: "", fieldValues: { length: "20", unit },
    }));
    assert.equal(cellValue(row, "length"), "20");
    assert.equal(cellValue(row, "unit"), unit);
    assert.equal(Number(cellValue(row, "unitWeight")), unit === "cm" ? 10 : 0.254);
    assert.equal(Number(cellValue(row, "unitFee")), unit === "cm" ? 20 : 0.508);
    assert.equal(computedSubtotal(row, "S925"), unit === "cm" ? "4" : "10.16");
    assert.equal(computedSubtotal(normalizeLoadedRow(row, "S925"), "S925"), computedSubtotal(row, "S925"));
  });
}
