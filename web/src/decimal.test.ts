import assert from "node:assert/strict";
import test from "node:test";
import { formatDecimal, formatDecimalText, formatMoneyNumber, formatUnitWeight, formatUnitWeightText, parseDecimal, roundDecimal } from "../../shared/decimal";

test("rounds business numbers to two decimals and strips trailing zeros", () => {
  assert.equal(roundDecimal(3.845), 3.85);
  assert.equal(formatDecimal(3.845), "3.85");
  assert.equal(formatDecimal(4.645), "4.65");
  assert.equal(formatDecimal(1.464945), "1.46");
  assert.equal(formatDecimal(50), "50");
  assert.equal(formatDecimal(16), "16");
  assert.equal(formatDecimal(10.7224), "10.72");
  assert.equal(formatDecimal(1833.6), "1833.6");
  assert.equal(formatDecimal(0), "0");
});

test("formats money with two fraction digits", () => {
  assert.equal(formatMoneyNumber(105.211616), "105.21");
  assert.equal(formatMoneyNumber(0), "0.00");
  assert.equal(formatMoneyNumber(16), "16.00");
  assert.equal(formatMoneyNumber(1233.24), "1233.24");
});

test("parses numeric text and ignores empty values", () => {
  assert.equal(parseDecimal(""), null);
  assert.equal(parseDecimal("   "), null);
  assert.equal(parseDecimal(null), null);
  assert.equal(parseDecimal("¥ 105.211616"), 105.211616);
  assert.equal(parseDecimal("1,233.24"), 1233.24);
  assert.equal(formatDecimalText(""), "");
  assert.equal(formatDecimalText("5.16755"), "5.17");
});

test("formats unit weight with three fraction digits", () => {
  assert.equal(formatUnitWeight(0.02), "0.020");
  assert.equal(formatUnitWeight(0.01999), "0.020");
  assert.equal(formatUnitWeight(0.032), "0.032");
  assert.equal(formatUnitWeight(7.69), "7.690");
  assert.equal(formatUnitWeight(0.195326), "0.195");
  assert.equal(formatUnitWeight(2.76 * 0.0254), "0.070");
  assert.equal(formatUnitWeightText(""), "");
  assert.equal(formatUnitWeightText("0.787"), "0.787");
  assert.equal(formatUnitWeightText("0.032"), "0.032");
});
