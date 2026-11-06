import assert from "node:assert/strict";
import test from "node:test";
import { formatReferenceFieldValue } from "./reference-field-types.js";

for (const label of ["石头重量(ct)", "石头重量", "重量"]) {
  test(`${label} retains carat precision without monetary rounding`, () => {
    for (const value of ["0", "0.003", "0.004", "0.005", "0.006", "0.008", "0.013", "0.003125", "1.23456789"]) {
      assert.equal(formatReferenceFieldValue(label, value), value);
    }
    assert.equal(formatReferenceFieldValue(label, "0.003000"), "0.003");
    assert.equal(formatReferenceFieldValue(label, " 0.003 "), "0.003");
    assert.equal(formatReferenceFieldValue(label, ""), "");
    assert.equal(formatReferenceFieldValue(label, undefined), "");
    for (const invalid of ["待确认", "NaN", "Infinity"]) {
      assert.equal(formatReferenceFieldValue(label, invalid), invalid);
    }
  });
}

test("stone precision does not change money, unit weight or specification formatting", () => {
  assert.equal(formatReferenceFieldValue("单价(CNY)", "1.235"), "1.24");
  assert.equal(formatReferenceFieldValue("损耗", "1.325"), "1.33");
  assert.equal(formatReferenceFieldValue("单位重量(g)", "0.003125"), "0.003");
  assert.equal(formatReferenceFieldValue("石头规格长", "1.23456789"), "1.23456789");
  assert.equal(formatReferenceFieldValue("倒模重量", "1.234"), "1.23");
});
