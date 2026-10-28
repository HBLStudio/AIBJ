import assert from "node:assert/strict";
import test from "node:test";
import { calculateQuoteCost, calculateSemiFinishedWeight, formatCalculationNumber, isZirconStoneRow, normalizeQuoteCalculationRows, normalizeStoredCalculation, parseStoredCalculation, quoteCostFieldsWithDerivedWeight, quoteCostInputFields, quoteRowAmount, supportsSemiFinishedWeight, validateQuoteCalculationInputs } from "../../shared/quote-calculation.js";

test("normalizes calculation rows from untrusted JSON", () => {
  assert.deepEqual(normalizeQuoteCalculationRows([
    { groupKey: "链条明细", quantity: 2, fieldValues: { length: 3, unitWeight: "0.5" } },
    { groupKey: "", quantity: "ignored" },
    "invalid",
  ]), [
    { groupKey: "链条明细", quantity: "2", fieldValues: { length: "3", unitWeight: "0.5" } },
  ]);
});

test("ignores malformed stored calculation snapshots", () => {
  assert.equal(parseStoredCalculation(null), null);
  const parsed = parseStoredCalculation({
    breakdown: { 银值: 1 },
    inputs: { material: "S925", fields: { 银价: "10" }, rows: [{ groupKey: "链条明细" }, null] },
    result: 1,
  });
  assert.deepEqual(parsed?.inputs.rows, [{ groupKey: "链条明细" }]);
});

test("normalizes malformed stored breakdown values to finite numbers", () => {
  const parsed = parseStoredCalculation({
    breakdown: { 银值: "12.5", 电镀费: "8", 石头成本: "not-a-number", 链条: null },
    inputs: { material: "S925", fields: {}, rows: [] },
    subtotal: "bad",
    multiplier: "Infinity",
    result: "NaN",
  });
  assert.equal(parsed?.breakdown.银值, 12.5);
  assert.equal(parsed?.breakdown.链条电镀费, 8);
  assert.equal(parsed?.breakdown.石头成本, 0);
  assert.equal(parsed?.breakdown.链条, 0);
  assert.equal(parsed?.breakdown.利润, 0);
  assert.equal(parsed?.totals.电镀费合计, 8);
  assert.equal(parsed?.subtotal, 0);
  assert.equal(parsed?.multiplier, 0);
  assert.equal(parsed?.result, 0);
});

test("sums chain length and accessory quantity into semi-finished weight", () => {
  const weight = calculateSemiFinishedWeight("S925", [
    { groupKey: "链条明细", fieldValues: { unitWeight: "1.2", length: "3" } },
    { groupKey: "配件明细", fieldValues: { unitWeight: "0.35", quantity: "2" } },
    { groupKey: "石头明细", fieldValues: { unitWeight: "99", quantity: "1" } },
  ]);
  assert.equal(weight, 4.3);
});

test("keeps chain weight correct when unit weight follows the selected length unit", () => {
  const weight = calculateSemiFinishedWeight("18K", [
    { groupKey: "链条明细", fieldValues: { unitWeight: "0.03048", length: "39.3700787", unit: "inch" } },
    { groupKey: "配件明细", fieldValues: { unitWeight: "0.4", quantity: "2" } },
  ]);
  assert.ok(Math.abs(weight - 2) < 0.000001);
});

test("does not calculate semi-finished weight for non-precious materials", () => {
  assert.equal(calculateSemiFinishedWeight("铜", [
    { groupKey: "链条明细", fieldValues: { unitWeight: "1.2", length: "3" } },
  ]), 0);
});

test("cost fields replace stored semi-finished weight with chain and accessory totals", () => {
  const rows = [
    { groupKey: "链条明细", fieldValues: { unitWeight: "7.69", length: "50" } },
    { groupKey: "配件明细", fieldValues: { unitWeight: "0.4", quantity: "2" } },
  ];
  const fields = quoteCostFieldsWithDerivedWeight(
    { 银价: "16", 半成品重量: "", 倒模重量: "9.2" },
    "S925",
    "套链（链条+吊坠）",
    rows,
  );
  assert.equal(fields.半成品重量, "4.65");
  assert.equal(fields.款式, "套链（链条+吊坠）");
  const fromSnapshot = quoteCostFieldsWithDerivedWeight(
    { 银价: "16", 半成品重量: "0" },
    "S925",
    "套链（链条+吊坠）",
    [{ groupKey: "链条明细", fieldValues: { length: "50" }, referenceSnapshot: { fields: { "单位重量(g)": 7.69 } } }],
  );
  assert.equal(fromSnapshot.半成品重量, "3.85");
  assert.equal(quoteCostFieldsWithDerivedWeight({ 半成品重量: "9" }, "铜", "", rows).半成品重量, "");
  assert.equal(quoteCostFieldsWithDerivedWeight({ 半成品重量: "9" }, "S925", "戒指", rows).半成品重量, "4.65");
  assert.equal(quoteCostFieldsWithDerivedWeight({ 半成品重量: "9" }, "S925", "耳圈", rows).半成品重量, "4.65");
});

test("supports semi-finished weight for every precious-material style after opening chain and accessory details", () => {
  assert.equal(supportsSemiFinishedWeight("S925", "戒指"), true);
  assert.equal(supportsSemiFinishedWeight("S925", "耳夹"), true);
  assert.equal(supportsSemiFinishedWeight("S925", "定制配件"), true);
  assert.equal(supportsSemiFinishedWeight("S925", "石位链-手链"), true);
  assert.equal(supportsSemiFinishedWeight("18K", "戒指"), true);
  assert.equal(supportsSemiFinishedWeight("S925", "耳圈"), true);
  assert.equal(supportsSemiFinishedWeight("S925", "耳钉"), true);
  assert.equal(calculateSemiFinishedWeight("S925", [
    { groupKey: "链条明细", fieldValues: { unitWeight: "1.2", length: "3" } },
    { groupKey: "配件明细", fieldValues: { unitWeight: "0.35", quantity: "2" } },
  ], { 款式: "耳夹" }), 4.3);
  assert.equal(supportsSemiFinishedWeight("S925", "套链（链条+吊坠）"), true);
  assert.equal(supportsSemiFinishedWeight("18K", "套链（链条+吊坠）"), true);
  assert.equal(supportsSemiFinishedWeight("铜", "套链（链条+吊坠）"), false);
  assert.equal(supportsSemiFinishedWeight("S925"), true);
  const leftoverRows = [
    { groupKey: "链条明细", fieldValues: { unitWeight: "7.69", length: "50" } },
    { groupKey: "配件明细", fieldValues: { unitWeight: "0.4", quantity: "2" } },
  ];
  assert.ok(Math.abs(calculateSemiFinishedWeight("S925", leftoverRows, { 款式: "戒指" }) - 4.645) < 0.000001);
  assert.equal(
    calculateSemiFinishedWeight("S925", leftoverRows, { 款式: "耳圈" }),
    calculateSemiFinishedWeight("S925", leftoverRows, { 款式: "套链（链条+吊坠）" }),
  );
});

test("treats catalog meter rates with length 50 as 50cm for both weight and labor", () => {
  const rows = [
    {
      groupKey: "链条明细",
      fieldValues: { unitFee: "7.69", length: "50", unit: "m" },
      referenceSnapshot: { fields: { "单位重量(g)": 7.69, "单位工费(CNY)": 7.69 } },
    },
  ];
  const fields = quoteCostFieldsWithDerivedWeight(
    { 银价: "16", 半成品重量: "", 倒模重量: "9.2" },
    "S925",
    "套链（链条+吊坠）",
    rows,
  );
  assert.equal(fields.半成品重量, "3.85");
  const result = calculateQuoteCost("S925", fields, rows);
  assert.equal(result.breakdown.半成品工费, 3.85);
  assert.equal(result.breakdown.银值, 208.8);
});

test("does not copy unit fee into semi-finished weight when unit weight is missing", () => {
  assert.equal(calculateSemiFinishedWeight("S925", [
    { groupKey: "链条明细", fieldValues: { unitFee: "7.69", length: "50", unit: "m" } },
  ]), 0);
});

test("uses spec chain length only when the chain row has no wearing length", () => {
  assert.equal(formatCalculationNumber(calculateSemiFinishedWeight("S925", [
    { groupKey: "链条明细", fieldValues: { unitWeight: "7.69", unit: "m" } },
  ], { 规格: "链长：7.5inch" })), "1.46");
  assert.equal(formatCalculationNumber(calculateSemiFinishedWeight("S925", [
    { groupKey: "链条明细", fieldValues: { unitWeight: "7.69", length: "50", unit: "m" } },
  ], { 识别结果: JSON.stringify({ 规格: "链长: 7.5inch" }) })), "3.85");
});

test("keeps already-converted meter lengths under 10 as meters", () => {
  assert.equal(formatCalculationNumber(calculateSemiFinishedWeight("S925", [
    { groupKey: "链条明细", fieldValues: { unitWeight: "7.69", length: "0.5", unit: "m" } },
  ])), "3.85");
});

test("uses cm wearing length with per-meter catalog rates", () => {
  assert.equal(formatCalculationNumber(calculateSemiFinishedWeight("S925", [
    { groupKey: "链条明细", fieldValues: { unitWeight: "7.69", length: "50", unit: "cm" } },
  ])), "3.85");
});

test("calculates silver value from semi-finished and casting weights", () => {
  const result = calculateQuoteCost("S925", { 银价: "10", 半成品重量: "3", 倒模重量: "2" }, [
    { groupKey: "倒模费", unitPrice: "0.4", quantity: "5" },
    { groupKey: "链条明细", fieldValues: { unitFee: "2", length: "3" } },
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：天然钻", fieldValues: { unit: "ct", unitPrice: "10", stoneWeight: "0.5", quantity: "2" } },
  ]);
  assert.equal(result.breakdown.银值, 50);
  assert.equal(result.breakdown.倒模费, 2);
  assert.equal(result.breakdown.半成品工费, 6);
  assert.equal(result.breakdown.石头成本, 10);
  assert.equal(result.subtotal, 68);
  assert.equal(result.multiplier, 1.04);
  assert.equal(result.result, 70.72);
});

test("calculates gold value with the material fineness and loss factors", () => {
  const result = calculateQuoteCost("18K", { 足金金价: "800", 半成品重量: "3", 倒模重量: "2" }, []);
  assert.equal(result.breakdown.金值, 3352.2);
  assert.equal(calculateQuoteCost("9K", { 足金金价: "800", 半成品重量: "3", 倒模重量: "2" }, []).breakdown.金值, 1731.6);
  assert.equal(calculateQuoteCost("10K", { 足金金价: "800", 半成品重量: "3", 倒模重量: "2" }, []).breakdown.金值, 1909.2);
});

test("uses casting weight stored in the recognition result for gold", () => {
  const result = calculateQuoteCost("10K", {
    足金金价: "600",
    半成品重量: "0.16755",
    识别结果: JSON.stringify({ 倒模重量: "5g" }),
  }, []);
  assert.equal(result.breakdown.金值, 1479.88);
});

test("calculates 24K and PT950 gold values using their dedicated rules", () => {
  assert.equal(calculateQuoteCost("24K", { 足金金价: "800", 半成品重量: "2", 倒模重量: "0" }, []).breakdown.金值, 1728);
  assert.equal(calculateQuoteCost("PT950", { 足金金价: "800", 半成品重量: "2", 倒模重量: "0" }, []).breakdown.金值, 1920);
  assert.equal(calculateQuoteCost("PT900", { 足金金价: "800", 半成品重量: "2", 倒模重量: "0" }, []).breakdown.金值, 1920);
});

test("uses piece pricing for PCS diamond rows", () => {
  const result = calculateQuoteCost("18K", {}, [
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：培育钻", fieldValues: { unit: "pcs", unitPrice: "100", stoneWeight: "0.5", quantity: "2" } },
  ]);
  assert.equal(result.breakdown.石头成本, 200);
  assert.equal(result.result, 200);
});

test("preserves an explicit zero quantity instead of defaulting it to one", () => {
  const result = calculateQuoteCost("S925", {}, [
    { groupKey: "其他费", unitPrice: "25", quantity: "0" },
  ]);
  assert.equal(result.breakdown.其他费, 0);
});

test("allows an empty gold price but still requires weight-priced stone weight", () => {
  assert.equal(validateQuoteCalculationInputs("18K", { 足金金价: "" }, []), null);
  assert.equal(validateQuoteCalculationInputs("S925", {}, [
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：天然钻", fieldValues: { unit: "ct", unitPrice: "10" } },
  ]), "quote_stone_weight_required");
  assert.equal(validateQuoteCalculationInputs("S925", {}, [
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：天然钻", fieldValues: { unit: "pcs", unitPrice: "10", quantity: "2" } },
  ]), null);
});

test("removes casting fees for gold even when a row was previously saved", () => {
  const result = calculateQuoteCost("18K", {}, [
    { groupKey: "倒模费", unitPrice: "2", quantity: "3", subtotal: "999999" },
  ]);
  assert.equal(result.breakdown.倒模费, 0);
  assert.equal(result.result, 0);
});

test("includes gold casting weight in metal value without charging a casting fee", () => {
  const result = calculateQuoteCost("10K", { 足金金价: "600", 半成品重量: "1", 倒模重量: "2", 款式: "套链（链条+吊坠）" }, [
    { groupKey: "倒模费", unitPrice: "0.4", quantity: "2" },
  ]);
  assert.equal(result.breakdown.金值, 859.14);
  assert.equal(result.breakdown.倒模费, 0);
});

test("uses a manually edited detail subtotal in the final quote", () => {
  const result = calculateQuoteCost("S925", {}, [
    { groupKey: "石头明细", unitPrice: "30", quantity: "1", subtotal: "42" },
  ]);
  assert.equal(result.breakdown.石头成本, 42);
  assert.equal(result.result, 43.68);
});

test("applies stone loss by pricing type and excludes pearl from stone cost", () => {
  const result = calculateQuoteCost("S925", {}, [
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：天然钻", fieldValues: { unit: "pcs", unitPrice: "10", quantity: "2", loss: "1.2" } },
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：培育钻", fieldValues: { unit: "pcs", unitPrice: "10", quantity: "2", loss: "1.2" } },
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：莫桑", fieldValues: { unit: "ct", unitPrice: "10", stoneWeight: "0.5", quantity: "2", loss: "1.2" } },
    { groupKey: "珍珠费", unitPrice: "8", quantity: "1" },
  ]);
  assert.equal(result.breakdown.石头成本, 56);
  assert.equal(result.breakdown.珍珠费, 8);
  assert.equal(result.totals.石头成本合计, 56);
});

test("ignores gold accessory unit fee and manual subtotal", () => {
  const accessory = { groupKey: "配件明细", unitPrice: "2", fieldValues: { quantity: "1", unitFee: "2" }, subtotal: "2" };
  const chain = { groupKey: "链条明细", fieldValues: { unitFee: "19", length: "1" }, subtotal: "19" };
  assert.equal(quoteRowAmount(accessory, "10K"), 0);
  assert.equal(quoteRowAmount(chain, "10K"), 0);
  assert.equal(quoteRowAmount(accessory, "S925"), 2);
  assert.equal(quoteRowAmount(chain, "S925"), 19);
});

test("does not charge gold chain or accessory labor", () => {
  const result = calculateQuoteCost("10K", {}, [
    { groupKey: "倒模费", unitPrice: "2", quantity: "1" },
    { groupKey: "镶工费", unitPrice: "3", quantity: "1" },
    { groupKey: "石头明细", unitPrice: "5", quantity: "1" },
    { groupKey: "其他费", unitPrice: "7", quantity: "1" },
    { groupKey: "胚底费", unitPrice: "11", quantity: "1" },
    { groupKey: "石位链工费", unitPrice: "23", quantity: "1" },
    { groupKey: "链条电镀费", unitPrice: "13", quantity: "1" },
    { groupKey: "珍珠费", subtotal: "17" },
    { groupKey: "链条明细", fieldValues: { unitFee: "19", length: "1" } },
    { groupKey: "配件明细", unitPrice: "2", fieldValues: { quantity: "1" }, subtotal: "2" },
  ]);
  assert.equal(result.breakdown.倒模费, 0);
  assert.equal(result.breakdown.镶工费, 3);
  assert.equal(result.breakdown.石头成本, 5);
  assert.equal(result.breakdown.其他费, 7);
  assert.equal(result.breakdown.胚底费, 11);
  assert.equal(result.breakdown.链条电镀费, 0);
  assert.equal(result.breakdown.倒模电镀费, 0);
  assert.equal(result.breakdown.珍珠费, 0);
  assert.equal(result.breakdown.半成品工费, 0);
  assert.equal(result.breakdown.链条, 0);
  assert.equal(result.breakdown.配件, 0);
  assert.equal(result.breakdown.石位链工费, 0);
  assert.equal(result.subtotal, 26);
});

test("clears gold chain and accessory labor from an older stored snapshot", () => {
  const result = normalizeStoredCalculation("10K", {
    ruleVersion: "metal-value-v2",
    breakdown: { 银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0, 镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 利润: 0, 珍珠费: 0 },
    subtotal: 0,
    multiplier: 1,
    result: 0,
    inputs: { material: "10K", fields: {}, rows: [{ groupKey: "链条明细", unitPrice: "12", fieldValues: { length: "2" } }, { groupKey: "配件明细", unitPrice: "3", fieldValues: { quantity: "4" } }] },
  });
  assert.equal(result.breakdown.链条, 0);
  assert.equal(result.breakdown.配件, 0);
  assert.equal(result.breakdown.半成品工费, 0);
  assert.equal(result.subtotal, 0);
});

test("uses the profit amount as-is and does not multiply by 件数", () => {
  const result = calculateQuoteCost("S925", { 款式: "戒指" }, [
    { groupKey: "利润", unitPrice: "4", quantity: "15" },
    { groupKey: "利润", fieldValues: { 利润: "2.5", 件数: "8" } },
  ]);
  assert.equal(result.breakdown.利润, 6.5);
  assert.equal(result.totals.工费合计, 6.5);
});

test("excludes casting weight and casting fees for stainless steel", () => {
  const result = calculateQuoteCost("不锈钢", { 倒模重量: "2", 款式: "戒指" }, [
    { groupKey: "倒模费", unitPrice: "0.4", quantity: "5" },
  ]);
  assert.equal(result.breakdown.倒模费, 0);
  assert.equal(result.result, 0);
});

test("includes valid chain and accessory costs for stainless steel while preserving independent fee rules", () => {
  const fields = { 款式: "套链（链条+吊坠）" };
  const rows = [
    { groupKey: "链条明细", unitPrice: "2", quantity: "1", fieldValues: { length: "1" } },
    { groupKey: "配件明细", unitPrice: "3", quantity: "1" },
    { groupKey: "执抛费", unitPrice: "5", quantity: "1" },
    { groupKey: "链条电镀费", unitPrice: "7", quantity: "1" },
    { groupKey: "倒模电镀费", unitPrice: "11", quantity: "1" },
    { groupKey: "利润", unitPrice: "13", quantity: "1" },
    { groupKey: "石头明细", unitPrice: "17", quantity: "1" },
    { groupKey: "焊接费", unitPrice: "19", quantity: "1" },
    { groupKey: "其他费", unitPrice: "23", quantity: "1" },
    { groupKey: "珍珠费", subtotal: "29" },
    { groupKey: "版费", unitPrice: "31", quantity: "1" },
  ];
  const result = calculateQuoteCost("不锈钢", fields, rows);
  assert.equal(result.breakdown.石头成本, 17);
  assert.equal(result.breakdown.焊接费, 0);
  assert.equal(result.breakdown.其他费, 23);
  assert.equal(result.breakdown.珍珠费, 29);
  assert.equal(result.breakdown.版费, 31);
  assert.equal(result.breakdown.半成品工费, 5);
  assert.equal(result.breakdown.执抛费, 0);
  assert.equal(result.breakdown.链条电镀费, 0);
  assert.equal(result.breakdown.倒模电镀费, 0);
  assert.equal(result.breakdown.利润, 0);
  assert.equal(result.subtotal, 74);

  const restored = normalizeStoredCalculation("不锈钢", {
    ruleVersion: "metal-value-v2",
    breakdown: { ...result.breakdown, 半成品工费: 5, 执抛费: 7, 链条电镀费: 11, 倒模电镀费: 13, 利润: 17 },
    subtotal: 0,
    multiplier: 1,
    result: 0,
    inputs: { material: "不锈钢", fields, rows },
  }, fields);
  assert.equal(restored.breakdown.半成品工费, 5);
  assert.equal(restored.breakdown.执抛费, 0);
  assert.equal(restored.breakdown.链条电镀费, 0);
  assert.equal(restored.breakdown.倒模电镀费, 0);
  assert.equal(restored.breakdown.利润, 0);
  assert.equal(restored.subtotal, 74);
});

test("excludes casting weight and casting fees for plain-chain styles", () => {
  const result = calculateQuoteCost("S925", { 银价: "10", 半成品重量: "3", 倒模重量: "2", 款式: "素链-项链" }, [
    { groupKey: "倒模费", unitPrice: "0.4", quantity: "5" },
  ]);
  assert.equal(result.breakdown.银值, 30);
  assert.equal(result.breakdown.倒模费, 0);
  assert.equal(result.result, 31.2);
});

test("includes base fee as an independent cost item", () => {
  const result = calculateQuoteCost("10K", {}, [
    { groupKey: "胚底费", unitPrice: "12.5", quantity: "2" },
  ]);
  assert.equal(result.breakdown.胚底费, 25);
  assert.equal(result.subtotal, 25);
  assert.equal(result.totals.工费合计, 25);
});

test("adds base fee into labor totals with other labor items", () => {
  const result = calculateQuoteCost("10K", {}, [
    { groupKey: "胚底费", unitPrice: "11", quantity: "1" },
    { groupKey: "镶工费", unitPrice: "3", quantity: "1" },
    { groupKey: "其他费", unitPrice: "7", quantity: "1" },
  ]);
  assert.equal(result.breakdown.胚底费, 11);
  assert.equal(result.totals.工费合计, 21);
  assert.equal(result.subtotal, 21);
});

test("excludes S925 base fees omitted by required recognition fields", () => {
  const fields = { 款式: "套链（链条+吊坠）" };
  const result = calculateQuoteCost("S925", fields, [
    { groupKey: "胚底费", unitPrice: "12.5", quantity: "2" },
  ]);
  assert.equal(result.breakdown.胚底费, 0);
  assert.equal(result.subtotal, 0);
  assert.equal(result.totals.工费合计, 0);

  const restored = normalizeStoredCalculation("S925", {
    ruleVersion: "metal-value-v2",
    breakdown: { 银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0, 镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 25, 版费: 0, 半成品工费: 0, 利润: 0, 珍珠费: 0 },
    subtotal: 25,
    multiplier: 1.04,
    result: 26,
    inputs: { material: "S925", fields, rows: [{ groupKey: "胚底费", unitPrice: "12.5", quantity: "2" }] },
  }, fields);
  assert.equal(restored.breakdown.胚底费, 0);
  assert.equal(restored.subtotal, 0);
  assert.equal(restored.totals.工费合计, 0);
});

test("keeps chain and casting plating fees separate", () => {
  const result = calculateQuoteCost("S925", {}, [
    { groupKey: "链条电镀费", unitPrice: "2", quantity: "3" },
    { groupKey: "倒模电镀费", unitPrice: "5", quantity: "2" },
  ]);
  assert.equal(result.breakdown.链条电镀费, 6);
  assert.equal(result.breakdown.倒模电镀费, 10);
  assert.equal(result.subtotal, 16);
  assert.equal(result.totals.电镀费合计, 16);
});

test("includes stone-chain labor in silver quote cost", () => {
  const result = calculateQuoteCost("S925", {}, [
    { groupKey: "石位链工费", unitPrice: "7", quantity: "2" },
  ]);
  assert.equal(result.breakdown.石位链工费, 14);
  assert.equal(result.subtotal, 14);
  assert.equal(result.result, 14.56);
  assert.equal(result.totals.工费合计, 14);
});

test("reads stone-chain unit price from the reference 工费(CNY) field", () => {
  const result = calculateQuoteCost("S925", { 款式: "石位链-手链" }, [
    {
      groupKey: "石位链工费",
      quantity: "1",
      referenceSnapshot: { fields: { "工费(CNY)": 30.45, 石头材质: ["锆石"], "长度(inch)": "7.0" } },
    },
  ]);
  assert.equal(result.breakdown.石位链工费, 30.45);
  assert.equal(result.totals.工费合计, 30.45);
});

test("keeps gold chain and accessory labor out of purchase cost and labor totals", () => {
  const result = calculateQuoteCost("18K", {}, [
    { groupKey: "链条明细", unitPrice: "20", fieldValues: { length: "1" } },
    { groupKey: "配件明细", unitPrice: "10", fieldValues: { quantity: "1" } },
    { groupKey: "镶工费", unitPrice: "3", quantity: "1" },
    { groupKey: "其他费", unitPrice: "7", quantity: "1" },
  ]);
  assert.equal(result.breakdown.链条, 0);
  assert.equal(result.breakdown.配件, 0);
  assert.equal(result.breakdown.半成品工费, 0);
  assert.equal(result.totals.工费合计, 10);
  assert.equal(result.subtotal, 10);
});

test("stone-chain styles charge casting fee and casting plating", () => {
  const result = calculateQuoteCost("S925", { 款式: "石位链-项链", 倒模重量: "2" }, [
    { groupKey: "倒模费", unitPrice: "0.4", quantity: "5" },
    { groupKey: "倒模电镀费", unitPrice: "3", quantity: "1" },
  ]);
  assert.equal(result.breakdown.倒模费, 2);
  assert.equal(result.breakdown.倒模电镀费, 3);
  assert.equal(result.subtotal, 5);
});

test("shows base fee without adding it to purchase cost", () => {
  const result = calculateQuoteCost("S925", {}, [
    { groupKey: "版费", unitPrice: "18", quantity: "1" },
    { groupKey: "镶工费", unitPrice: "2", quantity: "1" },
  ]);
  assert.equal(result.breakdown.版费, 18);
  assert.equal(result.breakdown.镶工费, 2);
  assert.equal(result.subtotal, 2);
  assert.equal(result.result, 2.08);
});

test("keeps base fee visible for gold without including it in cost", () => {
  const result = calculateQuoteCost("18K", {}, [
    { groupKey: "版费", unitPrice: "18", quantity: "1" },
  ]);
  assert.equal(result.breakdown.版费, 18);
  assert.equal(result.subtotal, 0);
  assert.equal(result.result, 0);
});

test("removes metal values from a stored snapshot when material is copper", () => {
  const result = normalizeStoredCalculation("铜", {
    ruleVersion: "metal-value-v2",
    breakdown: {
      银值: 45.44,
      金值: 12,
      倒模费: 2,
      石头成本: 3.7,
      执抛费: 0,
      链条电镀费: 0,
      倒模电镀费: 0,
      镶工费: 0.2,
      焊接费: 0,
      其他费: 0,
      胚底费: 0,
      版费: 0,
      半成品工费: 4.41,
      利润: 0,
      珍珠费: 0,
    },
    subtotal: 0,
    multiplier: 1,
    result: 0,
    inputs: { material: "S925", fields: {}, rows: [] },
  });
  assert.equal(result.breakdown.银值, 0);
  assert.equal(result.breakdown.金值, 0);
  assert.equal(result.subtotal, 10.31);
  assert.equal(result.result, 10.72);
});

test("recalculates the applicable metal value from current pricing fields", () => {
  const result = normalizeStoredCalculation("S925", {
    ruleVersion: "metal-value-v2",
    breakdown: {
      银值: 1,
      金值: 99,
      倒模费: 0,
      石头成本: 0,
      执抛费: 0,
      链条电镀费: 0,
      倒模电镀费: 0,
      镶工费: 0,
      焊接费: 0,
      其他费: 0,
      胚底费: 0,
      版费: 0,
      半成品工费: 0,
      利润: 0,
      珍珠费: 0,
    },
    subtotal: 0,
    multiplier: 1,
    result: 0,
    inputs: { material: "S925", fields: { 银价: "10", 半成品重量: "1", 倒模重量: "0" }, rows: [] },
  }, { 银价: "20", 半成品重量: "2", 倒模重量: "1" });
  assert.equal(result.breakdown.银值, 60);
  assert.equal(result.breakdown.金值, 0);
  assert.equal(result.result, 62.4);
});

test("removes a legacy casting fee and casting weight from a plain-chain snapshot", () => {
  const result = normalizeStoredCalculation("S925", {
    ruleVersion: "metal-value-v2",
    breakdown: {
      银值: 50,
      金值: 0,
      倒模费: 2,
      石头成本: 0,
      执抛费: 0,
      链条电镀费: 0,
      倒模电镀费: 0,
      镶工费: 0,
      焊接费: 0,
      其他费: 0,
      胚底费: 0,
      版费: 0,
      半成品工费: 0,
      利润: 0,
      珍珠费: 0,
    },
    subtotal: 52,
    multiplier: 1,
    result: 52,
    inputs: { material: "S925", fields: { 银价: "10", 半成品重量: "3", 倒模重量: "2", 款式: "素链-手链" }, rows: [] },
  });
  assert.equal(result.breakdown.银值, 30);
  assert.equal(result.breakdown.倒模费, 0);
  assert.equal(result.result, 31.2);
});

const mismatchedStyleRows = [
  { groupKey: "倒模费", unitPrice: "0.4", quantity: "9.2", subtotal: "3.68" },
  { groupKey: "执抛费", unitPrice: "2.5", quantity: "1" },
  { groupKey: "链条电镀费", unitPrice: "12", quantity: "1" },
  { groupKey: "链条明细", fieldValues: { unitFee: "7.5", length: "40" } },
  { groupKey: "配件明细", unitPrice: "1.8", quantity: "1" },
];
const storedStoneChainFields = { 材质: "S925", 款式: "石位链-手链", 银价: "16", 倒模重量: "9.2" };

test("stone-chain styles include casting, polish, plating and chain labor", () => {
  const stored = calculateQuoteCost("S925", storedStoneChainFields, mismatchedStyleRows);
  assert.equal(stored.breakdown.倒模费, 3.68);
  assert.equal(stored.breakdown.执抛费, 2.5);
  assert.equal(stored.breakdown.链条电镀费, 12);
  assert.equal(stored.breakdown.半成品工费, 4.8);
  assert.equal(stored.totals.工费合计, 10.98);
  assert.equal(stored.totals.电镀费合计, 12);

  const pageStyle = calculateQuoteCost("S925", quoteCostInputFields(storedStoneChainFields, "S925", "套链（链条+吊坠）"), [
    ...mismatchedStyleRows,
    { groupKey: "石位链工费", unitPrice: "10", quantity: "1" },
  ]);
  assert.equal(pageStyle.breakdown.倒模费, 3.68);
  assert.equal(pageStyle.breakdown.石位链工费, 0);

  const emptyStyle = calculateQuoteCost("S925", quoteCostInputFields(storedStoneChainFields, "S925", ""), mismatchedStyleRows);
  assert.equal(emptyStyle.breakdown.倒模费, 3.68);
  assert.equal(emptyStyle.breakdown.半成品工费, 4.8);
});

test("prefers fieldValues unit price over a zero row unitPrice", () => {
  const result = calculateQuoteCost("S925", {}, [
    { groupKey: "执抛费", unitPrice: "0", quantity: "1", fieldValues: { unitPrice: "2.5" } },
  ]);
  assert.equal(result.breakdown.执抛费, 2.5);
});

test("reads fullwidth unit-price snapshot labels", () => {
  const result = calculateQuoteCost("S925", {}, [
    { groupKey: "执抛费", quantity: "1", referenceSnapshot: { fields: { "单价（CNY）": "2.5" } } },
  ]);
  assert.equal(result.breakdown.执抛费, 2.5);
});

test("treats custom stone as zircon when auxiliary info contains 锆石", () => {
  assert.equal(isZirconStoneRow({ groupKey: "石头明细", auxiliaryInfo: "锆石" }), true);
  assert.equal(isZirconStoneRow({ groupKey: "石头明细", auxiliaryInfo: "白色锆石 2mm" }), true);
  assert.equal(isZirconStoneRow({ groupKey: "石头明细", auxiliaryInfo: "石头材质：锆石" }), true);
  assert.equal(isZirconStoneRow({ groupKey: "石头明细", auxiliaryInfo: "" }), false);
  assert.equal(isZirconStoneRow({ groupKey: "石头明细", auxiliaryInfo: "自定义明细" }), false);
  assert.equal(isZirconStoneRow({ groupKey: "石头明细", auxiliaryInfo: "石头材质：其他" }), false);
  assert.equal(isZirconStoneRow({ groupKey: "石头明细", auxiliaryInfo: "石头材质：莫桑" }), false);
});

test("falls back to stored stone cost when live unit price is missing", () => {
  const result = calculateQuoteCost("S925", {}, [
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：锆石", fieldValues: { 石头成本: "12.5" } },
  ]);
  assert.equal(result.breakdown.石头成本, 12.5);
  assert.equal(result.totals.石头成本合计, 12.5);
});

test("does not overwrite an explicit matched stone unit price of 0 with stored cost", () => {
  const result = calculateQuoteCost("S925", {}, [
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：锆石", fieldValues: { unitPrice: "0", quantity: "2", 石头成本: "12.5" } },
  ]);
  assert.equal(result.breakdown.石头成本, 0);
});

test("prices pearl piece and length rows separately without defaulting empty measure to 1", () => {
  const piece = calculateQuoteCost("S925", {}, [
    { groupKey: "珍珠费", unitPrice: "1.25", quantity: "4", fieldValues: { unit: "颗", quantity: "4" } },
  ]);
  assert.equal(piece.breakdown.珍珠费, 5);
  const length = calculateQuoteCost("S925", {}, [
    { groupKey: "珍珠费", unitPrice: "8.5", fieldValues: { unit: "厘米", length: "2.5" } },
  ]);
  assert.equal(length.breakdown.珍珠费, 21.25);
  const empty = calculateQuoteCost("S925", {}, [
    { groupKey: "珍珠费", unitPrice: "8", fieldValues: { unit: "颗" } },
  ]);
  assert.equal(empty.breakdown.珍珠费, 0);
  const historical = calculateQuoteCost("S925", {}, [
    { groupKey: "珍珠费", unitPrice: "8", quantity: "1" },
  ]);
  assert.equal(historical.breakdown.珍珠费, 8);
});

test("applies catalog 9K 0.39 / 10K 0.43 fineness after SKU match", () => {
  const fields = {
    款式: "素链-项链",
    足金金价: "800",
    倒模重量: "0.5",
    跳过确认工费: true,
    上架款K金素链: {
      businessId: "KGSL-0001",
      sku: "FC01-G-0.7-16",
      确认工费: 30,
      预估金重: 0.5,
      损耗: 1.03,
      "补口费/克": 5.4,
    },
  };
  const tenK = calculateQuoteCost("10K", fields, []);
  assert.equal(tenK.breakdown.金值, 177.16);
  assert.equal(tenK.breakdown.补口费, 1.9);
  const nineK = calculateQuoteCost("9K", fields, []);
  assert.equal(nineK.breakdown.金值, 160.68);
  assert.equal(nineK.breakdown.补口费, 2.04);
});

test("quotes matched K-gold plain-chain SKUs with catalog gold and labor formulas", () => {
  const fields = {
    款式: "素链-项链",
    足金金价: "800",
    倒模重量: "0.5",
    跳过确认工费: true,
    上架款K金素链: {
      businessId: "KGSL-0001",
      sku: "FC01-G-0.7-16",
      确认工费: 30,
      电镀费: 0,
      预估金重: 0.5,
      损耗: 1.03,
      "补口费/克": 5.4,
    },
  };
  const result = calculateQuoteCost("18K", fields, [
    { groupKey: "链条明细", unitPrice: "999", fieldValues: { length: "10" } },
    { groupKey: "石头明细", unitPrice: "50", quantity: "2" },
    { groupKey: "其他费", unitPrice: "5", quantity: "1" },
  ]);
  assert.equal(result.breakdown.金值, 311.06);
  assert.equal(result.breakdown.基础工费, 19);
  assert.equal(result.breakdown.补口费, 0.82);
  assert.equal(result.breakdown.其他费, 5);
  assert.equal(result.breakdown.链条, 0);
  assert.equal(result.breakdown.石头成本, 0);
  assert.equal(result.totals.工费合计, 24.82);
  assert.equal(result.subtotal, 335.88);
  assert.equal(result.multiplier, 1);
  assert.equal(result.result, 335.88);
});

test("applies 采购系数 to catalog quotes and keeps 其他费 in the formula subtotal", () => {
  const fields = {
    款式: "素链-项链",
    足金金价: "",
    倒模重量: "0.65",
    跳过确认工费: true,
    上架款K金素链: {
      businessId: "KGSL-0011",
      sku: "FC01-G-0.7-20",
      确认工费: 29,
      电镀费: 0,
      预估金重: 0.65,
      损耗: 1.0312,
      "补口费/克": 5.4,
    },
  };
  const emptyGold = calculateQuoteCost("14K", fields, []);
  assert.equal(emptyGold.breakdown.金值, 0);
  assert.equal(emptyGold.breakdown.基础工费, 22.75);
  assert.equal(emptyGold.breakdown.补口费, 1.71);
  assert.equal(emptyGold.breakdown.其他费, 0);
  assert.equal(emptyGold.subtotal, 24.46);
  assert.equal(emptyGold.multiplier, 1.04);
  assert.equal(emptyGold.result, 25.44);
  const withOtherFee = calculateQuoteCost("14K", fields, [
    { groupKey: "其他费", unitPrice: "5", quantity: "1" },
    { groupKey: "链条明细", unitPrice: "999", fieldValues: { length: "10" } },
  ]);
  assert.equal(withOtherFee.breakdown.其他费, 5);
  assert.equal(withOtherFee.breakdown.链条, 0);
  assert.equal(withOtherFee.subtotal, 29.46);
  assert.equal(withOtherFee.multiplier, 1.04);
  assert.equal(withOtherFee.result, 30.64);
  assert.equal(withOtherFee.totals.工费合计, 29.46);
});

test("catalog 基础工费 and 补口费 rows replace the formula amounts", () => {
  const fields = {
    款式: "素链-项链",
    足金金价: "500",
    倒模重量: "0.65",
    跳过确认工费: true,
    上架款K金素链: {
      businessId: "KGSL-0011",
      sku: "FC01-G-0.7-20",
      确认工费: 29,
      电镀费: 0,
      预估金重: 0.65,
      损耗: 1.0312,
      "补口费/克": 5.4,
    },
  };
  const formula = calculateQuoteCost("14K", fields, []);
  assert.equal(formula.breakdown.基础工费, 22.75);
  assert.equal(formula.breakdown.补口费, 1.71);
  const overridden = calculateQuoteCost("14K", fields, [
    { groupKey: "基础工费", subtotal: "30" },
    { groupKey: "补口费", subtotal: "2.5" },
    { groupKey: "其他费", unitPrice: "180", quantity: "1" },
    { groupKey: "链条明细", unitPrice: "999", fieldValues: { length: "10" } },
  ]);
  assert.equal(overridden.breakdown.基础工费, 30);
  assert.equal(overridden.breakdown.补口费, 2.5);
  assert.equal(overridden.breakdown.其他费, 180);
  assert.equal(overridden.breakdown.链条, 0);
  assert.equal(overridden.subtotal, 410.23);
  assert.equal(overridden.multiplier, 1);
  assert.equal(overridden.result, 410.23);
  assert.equal(overridden.totals.工费合计, 212.5);
  const byRate = calculateQuoteCost("14K", fields, [
    { groupKey: "基础工费", unitPrice: "15", quantity: "2" },
  ]);
  assert.equal(byRate.breakdown.基础工费, 30);
  const cleared = calculateQuoteCost("14K", fields, [{ groupKey: "其他费", unitPrice: "180", quantity: "1" }]);
  assert.equal(cleared.breakdown.基础工费, 22.75);
  assert.equal(cleared.breakdown.补口费, 1.71);
});

test("uses current 倒模重量 for catalog 金值 and snapshot 预估金重 for labor", () => {
  const result = calculateQuoteCost("18K", {
    款式: "素链-手链",
    足金金价: "800",
    倒模重量: "0.8",
    跳过确认工费: true,
    上架款K金素链: {
      businessId: "KGSL-0001",
      sku: "FC01-G-0.7-16",
      确认工费: 30,
      电镀费: 7,
      预估金重: 0.5,
      损耗: 1.03,
      "补口费/克": 5.4,
    },
  }, []);
  assert.equal(result.breakdown.金值, 497.7);
  assert.equal(result.breakdown.基础工费, 23.2);
  assert.equal(result.breakdown.补口费, 0.82);
});

test("rebuilds catalog cost from a stored snapshot with live 采购系数 and 其他费", () => {
  const fields = {
    款式: "素链-项链",
    足金金价: "800",
    倒模重量: "0.5",
    跳过确认工费: true,
    上架款K金素链: {
      businessId: "KGSL-0001",
      sku: "FC01-G-0.7-16",
      确认工费: 30,
      预估金重: 0.5,
      损耗: 1.03,
      "补口费/克": 5.4,
    },
  };
  const high = normalizeStoredCalculation("18K", {
    ruleVersion: "detail-totals-v1",
    breakdown: { 银值: 0, 金值: 1, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0, 镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 利润: 0, 珍珠费: 0 },
    subtotal: 1,
    multiplier: 1.04,
    result: 1.04,
    inputs: { material: "18K", fields, rows: [{ groupKey: "链条明细", unitPrice: "12", fieldValues: { length: "2" } }] },
  }, fields);
  assert.equal(high.multiplier, 1);
  assert.equal(high.result, 330.88);
  assert.equal(high.breakdown.链条, 0);
  const low = normalizeStoredCalculation("18K", {
    ruleVersion: "detail-totals-v1",
    breakdown: { 银值: 0, 金值: 1, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0, 镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 利润: 0, 珍珠费: 0 },
    subtotal: 1,
    multiplier: 1,
    result: 1,
    inputs: {
      material: "18K",
      fields: { ...fields, 足金金价: "" },
      rows: [{ groupKey: "其他费", unitPrice: "5", quantity: "1" }],
    },
  }, { ...fields, 足金金价: "" });
  assert.equal(low.breakdown.金值, 0);
  assert.equal(low.breakdown.其他费, 5);
  assert.equal(low.subtotal, 24.82);
  assert.equal(low.multiplier, 1.04);
  assert.equal(low.result, 25.81);
});
