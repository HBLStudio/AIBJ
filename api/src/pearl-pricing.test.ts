import assert from "node:assert/strict";
import test from "node:test";
import {
  isPearlLengthUnit,
  normalizePearlUnit,
  pearlCatalogUnitPrice,
  pearlLiveAmount,
  pearlMeasureAmount,
  pearlUnitPrice,
} from "../../shared/pearl-pricing.js";

const catalog = {
  新库存SKU: "P-100",
  商品名: "淡水珍珠 6mm",
  每颗单价: 1.25,
  每厘米单价: 8.5,
};

test("normalizes pearl units to 颗 or 厘米", () => {
  assert.equal(normalizePearlUnit(""), "颗");
  assert.equal(normalizePearlUnit("颗"), "颗");
  assert.equal(normalizePearlUnit("厘米"), "厘米");
  assert.equal(normalizePearlUnit("cm"), "厘米");
  assert.equal(isPearlLengthUnit("厘米"), true);
  assert.equal(isPearlLengthUnit(""), false);
});

test("uses matching catalog per-unit prices and never treats strand 单价 as a unit rate", () => {
  assert.equal(pearlCatalogUnitPrice(catalog, "颗"), 1.25);
  assert.equal(pearlCatalogUnitPrice(catalog, "厘米"), 8.5);
  assert.equal(pearlCatalogUnitPrice({ 单价: 30, 整条粒数: 51, 整条长度: 39 }, "颗"), null);
  assert.equal(pearlCatalogUnitPrice({ 单价: 30 }, "厘米"), null);
  assert.equal(pearlCatalogUnitPrice({ 每颗单价: 1.25, 单价: 30 }, "厘米"), null);
  assert.equal(pearlCatalogUnitPrice({ 每颗单价: 1.25 }, "颗"), 1.25);
  assert.equal(pearlCatalogUnitPrice({ 每颗单价: 0, 每厘米单价: 0, 单价: 30 }, "颗"), null);
  assert.equal(pearlCatalogUnitPrice({ 每颗单价: 0.676470588, 每厘米单价: 0.884615385, 单价: 30 }, "颗"), 0.676470588);
});

test("prices piece rows by quantity and length rows by length", () => {
  const piece = { unitPrice: "1.25", quantity: "4", fieldValues: { unit: "颗", quantity: "4" } };
  assert.equal(pearlMeasureAmount(piece), 4);
  assert.equal(pearlLiveAmount(piece), 5);
  const length = { unitPrice: "8.5", fieldValues: { unit: "厘米", length: "2.5" } };
  assert.equal(pearlMeasureAmount(length), 2.5);
  assert.equal(pearlLiveAmount(length), 21.25);
});

test("does not treat a missing pearl measure as 1", () => {
  const row = { unitPrice: "8", fieldValues: { unit: "颗" } };
  assert.equal(pearlMeasureAmount(row), null);
  assert.equal(pearlLiveAmount(row), 0);
});

test("falls back to catalog rate when the row unit price is empty", () => {
  const row = {
    quantity: "4",
    fieldValues: { unit: "颗", quantity: "4" },
    referenceSnapshot: { fields: catalog },
  };
  assert.equal(pearlUnitPrice(row), 1.25);
  assert.equal(pearlLiveAmount(row), 5);
});
