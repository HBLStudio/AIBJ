import assert from "node:assert/strict";
import test from "node:test";
import type { DetailRow } from "./quote-detail-model";
import { automaticSubtotal, cellValue, computedSubtotal, groupOverviewTotal, hasManualStoneWeightOverride, hasManualSubtotalOverride, manualStoneWeightOverrideHint, manualSubtotalOverrideHint, toggleChainUnit, togglePearlUnit } from "./quote-detail-calculations";
import { referenceRowFromRecord } from "./quote-detail-reference";

function feeRow(unitPrice: string, quantity: string, subtotal: string): DetailRow {
  return {
    id: "row-1",
    groupKey: "焊接费",
    sourceType: "reference",
    auxiliaryInfo: "",
    unitPrice,
    quantity,
    subtotal,
    note: "",
  };
}

test("does not flag a subtotal equal to its automatic fee calculation", () => {
  assert.equal(hasManualSubtotalOverride(feeRow("0.5", "1", "0.5"), "S925"), false);
  assert.equal(hasManualSubtotalOverride(feeRow("0.2", "4", "0.8"), "S925"), false);
  assert.equal(hasManualSubtotalOverride(feeRow("0.2", "4", "0.8000"), "S925"), false);
});

test("flags a subtotal that differs from its automatic fee calculation", () => {
  assert.equal(hasManualSubtotalOverride(feeRow("0.2", "4", "0.9"), "S925"), true);
  assert.match(manualSubtotalOverrideHint(feeRow("0.2", "4", "0.9"), "S925"), /不是系统查询结果/);
  assert.match(manualSubtotalOverrideHint(feeRow("0.2", "4", "0.9"), "S925"), /自动计算值：0\.8/);
});

function plateFeeRow(unitPrice: string, subtotal: string, quantity = "1"): DetailRow {
  return {
    id: "plate-1",
    groupKey: "版费",
    sourceType: "reference",
    auxiliaryInfo: "规格：戒指",
    unitPrice,
    quantity,
    subtotal,
    note: "",
    fieldValues: { unitPrice, quantity, subtotal },
  };
}

test("catalog 基础工费 and 补口费 use unitPrice times quantity", () => {
  const labor: DetailRow = {
    id: "labor",
    groupKey: "基础工费",
    sourceType: "custom",
    auxiliaryInfo: "",
    unitPrice: "15",
    quantity: "2",
    subtotal: "",
    note: "",
  };
  const patch: DetailRow = {
    ...labor,
    id: "patch",
    groupKey: "补口费",
    unitPrice: "1.25",
  };
  assert.equal(automaticSubtotal(labor, "14K"), "30");
  assert.equal(automaticSubtotal(patch, "14K"), "2.5");
});

function profitRow(unitPrice: string, quantity: string): DetailRow {
  return {
    id: "profit-1",
    groupKey: "利润",
    sourceType: "custom",
    auxiliaryInfo: "",
    unitPrice,
    quantity,
    subtotal: "",
    note: "",
    fieldValues: { unitPrice, quantity },
  };
}

test("does not multiply profit by 件数", () => {
  const row = profitRow("4", "15");
  assert.equal(automaticSubtotal(row, "S925"), "4");
  assert.equal(groupOverviewTotal([row], "利润", "S925"), "4");
  assert.equal(groupOverviewTotal([row, profitRow("2.5", "8")], "利润", "S925"), "6.5");
});

test("treats plate-fee catalog amount as the automatic subtotal", () => {
  assert.equal(automaticSubtotal(plateFeeRow("250", ""), "S925"), "250");
  assert.equal(automaticSubtotal(plateFeeRow("250", "", ""), "S925"), "250");
  assert.equal(hasManualSubtotalOverride(plateFeeRow("250", ""), "S925"), false);
  assert.equal(hasManualSubtotalOverride(plateFeeRow("250", "250"), "S925"), false);
  assert.equal(hasManualSubtotalOverride(plateFeeRow("250", "500"), "S925"), true);
  assert.equal(groupOverviewTotal([plateFeeRow("250", "500")], "版费", "S925"), "500");
  assert.equal(groupOverviewTotal([plateFeeRow("250", "")], "版费", "S925"), "250");
});

test("does not flag a custom plate-fee row that only has a typed subtotal", () => {
  const row: DetailRow = {
    id: "plate-custom",
    groupKey: "版费",
    sourceType: "custom",
    auxiliaryInfo: "",
    unitPrice: "",
    quantity: "1",
    subtotal: "250",
    note: "",
    fieldValues: { subtotal: "250" },
  };
  assert.equal(automaticSubtotal(row, "S925"), "");
  assert.equal(hasManualSubtotalOverride(row, "S925"), false);
  assert.equal(groupOverviewTotal([row], "版费", "S925"), "250");
});

function cultivatedDiamondRow(stoneWeight: string, catalog = 0.3): DetailRow {
  return {
    id: "lab-diamond",
    groupKey: "石头明细",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：培育钻；石头形状：梨形",
    unitPrice: "500",
    quantity: "8",
    subtotal: "",
    note: "",
    fieldValues: { unit: "ct", unitPrice: "500", stoneWeight, quantity: "8" },
    referenceSnapshot: { fields: { 石头材质: ["培育钻"], "石头重量(ct)": catalog, "单价(CNY)": 500 } },
  };
}

test("flags a cultivated diamond stone weight that differs from the catalog", () => {
  assert.equal(hasManualStoneWeightOverride(cultivatedDiamondRow("0.3")), false);
  assert.equal(hasManualStoneWeightOverride(cultivatedDiamondRow("0.3000")), false);
  assert.equal(hasManualStoneWeightOverride(cultivatedDiamondRow("0.5")), true);
  assert.match(manualStoneWeightOverrideHint(cultivatedDiamondRow("0.5")), /不是系统查询结果/);
  assert.match(manualStoneWeightOverrideHint(cultivatedDiamondRow("0.5")), /参考值：0\.3/);
  assert.equal(automaticSubtotal(cultivatedDiamondRow("0.5"), "S925"), "2000");
});

test("does not flag stone weight without a catalog snapshot", () => {
  const custom: DetailRow = {
    ...cultivatedDiamondRow("0.5"),
    sourceType: "custom",
    referenceSnapshot: undefined,
  };
  assert.equal(hasManualStoneWeightOverride(custom), false);
});

test("keeps a manual subtotal for every detail group", () => {
  const row = { id: "stone-manual", groupKey: "石头明细", sourceType: "custom", unitPrice: "", quantity: "", subtotal: "42", note: "", auxiliaryInfo: "石头材质：锆石", fieldValues: { unitPrice: "10", quantity: "2" } } as const;
  assert.equal(computedSubtotal(row, "S925"), "42");
});

test("does not apply loss to natural diamond PCS pricing", () => {
  const row = { id: "natural-diamond", groupKey: "石头明细", sourceType: "custom", unitPrice: "", quantity: "", subtotal: "", note: "", auxiliaryInfo: "石头材质：天然钻", fieldValues: { unit: "pcs", unitPrice: "10", quantity: "2", loss: "1.2" } } as const;
  assert.equal(automaticSubtotal(row, "S925"), "20");
});

test("falls back to stored stone cost when live unit price is missing", () => {
  const row = { id: "stored-stone", groupKey: "石头明细", sourceType: "custom", unitPrice: "", quantity: "", subtotal: "", note: "", auxiliaryInfo: "石头材质：锆石", fieldValues: { 石头成本: "12.5" } } as const;
  assert.equal(automaticSubtotal(row, "S925"), "12.5");
});

test("does not replace an explicit stone unit price of 0 with stored cost", () => {
  const row = { id: "zero-price-stone", groupKey: "石头明细", sourceType: "custom", unitPrice: "0", quantity: "2", subtotal: "", note: "", auxiliaryInfo: "石头材质：锆石", fieldValues: { unitPrice: "0", quantity: "2", 石头成本: "12.5" } } as const;
  assert.equal(automaticSubtotal(row, "S925"), "0");
});

test("uses stone-chain table 工费(CNY) as the unit price", () => {
  const row = {
    id: "stone-chain-1",
    groupKey: "石位链工费",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：锆石；石头形状：圆形；品质要求：普通品质；石头尺寸：3；长度：7.0；石头粒数：59",
    unitPrice: "",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: { fields: { "工费(CNY)": 30.45, 石头材质: ["锆石"] } },
  } as const;
  assert.equal(cellValue(row, "unitPrice"), "30.45");
  assert.equal(automaticSubtotal(row, "S925"), "30.45");
  const selected = referenceRowFromRecord({
    businessId: "SWLGF-0002",
    fields: [
      { label: "石头材质", value: "锆石" },
      { label: "工费(CNY)", value: "30.45" },
    ],
    images: [],
  }, "石位链工费", "S925");
  assert.equal(selected.unitPrice, "30.45");
  assert.equal(selected.fieldValues?.unitPrice, "30.45");
});

test("shows stone-chain subtotal from unit price times quantity", () => {
  const row = {
    id: "stone-chain-empty-subtotal",
    groupKey: "石位链工费",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：锆石；长度：7.5",
    unitPrice: "32.98",
    quantity: "1",
    subtotal: "",
    note: "",
    fieldValues: { unitPrice: "32.98", quantity: "1" },
  } as const;
  assert.equal(automaticSubtotal(row, "S925"), "32.98");
  assert.equal(computedSubtotal(row, "S925"), "32.98");
});

test("gold chain and accessory have no labor subtotal", () => {
  const chain = {
    id: "gold-chain",
    groupKey: "链条明细",
    sourceType: "reference",
    auxiliaryInfo: "链条名称：嘴唇链",
    unitPrice: "",
    quantity: "",
    subtotal: "12",
    note: "",
    fieldValues: { unitFee: "19", length: "50", unit: "cm" },
  } as const;
  const accessory = {
    id: "gold-accessory",
    groupKey: "配件明细",
    sourceType: "reference",
    auxiliaryInfo: "配件SKU：弹簧扣",
    unitPrice: "2",
    quantity: "1",
    subtotal: "2",
    note: "",
    fieldValues: { unitFee: "2", quantity: "1" },
  } as const;
  assert.equal(automaticSubtotal(chain, "10K"), "");
  assert.equal(computedSubtotal(chain, "10K"), "");
  assert.equal(groupOverviewTotal([chain], "链条明细", "10K"), "");
  assert.equal(automaticSubtotal(accessory, "10K"), "");
  assert.equal(computedSubtotal(accessory, "10K"), "");
  assert.equal(groupOverviewTotal([accessory], "配件明细", "10K"), "");
  assert.equal(automaticSubtotal(accessory, "S925"), "2");
});

test("treats chain catalog meter rates and length 50 as 50cm", () => {
  const row = {
    id: "chain-1",
    groupKey: "链条明细",
    sourceType: "reference",
    auxiliaryInfo: "链条名称：软金龙",
    unitPrice: "",
    quantity: "",
    subtotal: "",
    note: "",
    fieldValues: { unitFee: "7.69", length: "50", unit: "m" },
    referenceSnapshot: { fields: { "单位重量(g)": 7.69, "单位工费(CNY)": 7.69 } },
  } as const;
  assert.equal(automaticSubtotal(row, "S925"), "3.85");
  const selected = referenceRowFromRecord({
    businessId: "LT-S925-0001",
    fields: [
      { label: "单位重量(g)", value: "7.69" },
      { label: "单位工费(CNY)", value: "7.69" },
      { label: "单位", value: "米" },
    ],
    images: [],
  }, "链条明细", "S925");
  assert.equal(selected.fieldValues?.unit, "cm");
  assert.equal(selected.fieldValues?.unitWeight, "7.690");
  assert.equal(selected.fieldValues?.unitFee, "7.69");
});

test("toggles chain wearing length, unit weight and unit fee together", () => {
  const row = {
    id: "chain-toggle",
    groupKey: "链条明细",
    sourceType: "custom",
    auxiliaryInfo: "",
    unitPrice: "",
    quantity: "",
    subtotal: "",
    note: "",
    fieldValues: { unitWeight: "7.69", unitFee: "7.69", unit: "m", length: "50" },
  } as const;
  assert.equal(automaticSubtotal(row, "S925"), "3.85");
  const inch = toggleChainUnit(row);
  assert.equal(inch.fieldValues?.unit, "inch");
  assert.equal(inch.fieldValues?.length, "19.69");
  assert.equal(inch.fieldValues?.unitWeight, "0.195326");
  assert.equal(inch.fieldValues?.unitFee, "0.195326");
  assert.equal(automaticSubtotal(inch, "S925"), "3.85");
  const cm = toggleChainUnit(inch);
  assert.equal(cm.fieldValues?.unit, "cm");
  assert.equal(cm.fieldValues?.length, "50.01");
  assert.equal(cm.fieldValues?.unitWeight, "7.69");
  assert.equal(cm.fieldValues?.unitFee, "7.69");
  assert.equal(automaticSubtotal(cm, "S925"), "3.85");
});

test("reselecting a reference clears a manual subtotal", () => {
  const row = referenceRowFromRecord(
    { businessId: "stone-1", fields: [{ label: "石头材质", value: "培育钻" }, { label: "石头重量(ct)", value: "0.3" }], images: [] },
    "石头明细",
    "S925",
    { ...feeRow("10", "2", "99"), id: "existing-row", groupKey: "石头明细", note: "保留备注", fieldValues: { stoneWeight: "0.5" } },
  );
  assert.equal(row.id, "existing-row");
  assert.equal(row.note, "保留备注");
  assert.equal(row.subtotal, "");
  assert.equal(row.fieldValues?.stoneWeight, "0.3");
  assert.equal(row.referenceSnapshot?.fields?.["石头重量(ct)"], "0.3");
  assert.equal(hasManualStoneWeightOverride(row), false);
});

function pearlRow(overrides: Partial<DetailRow> = {}): DetailRow {
  return {
    id: "pearl-1",
    groupKey: "珍珠费",
    sourceType: "reference",
    auxiliaryInfo: "新库存SKU：P-100；商品名：淡水珍珠 6mm",
    unitPrice: "1.25",
    quantity: "4",
    subtotal: "5",
    note: "",
    fieldValues: { unit: "颗", quantity: "4", unitPrice: "1.25", length: "2.5" },
    referenceSnapshot: { fields: { 新库存SKU: "P-100", 每颗单价: 1.25, 每厘米单价: 8.5 } },
    ...overrides,
  };
}

test("prices pearl piece rows by quantity and length rows by length", () => {
  assert.equal(automaticSubtotal(pearlRow(), "S925"), "5");
  assert.equal(automaticSubtotal(togglePearlUnit(pearlRow()), "S925"), "21.25");
  assert.equal(automaticSubtotal({
    ...pearlRow(),
    unitPrice: "8",
    quantity: "",
    subtotal: "",
    fieldValues: { unit: "颗", unitPrice: "8" },
    referenceSnapshot: undefined,
  }, "S925"), "");
});

test("toggles pearl 颗/厘米 without converting quantity and length", () => {
  const length = togglePearlUnit(pearlRow());
  assert.equal(length.fieldValues?.unit, "厘米");
  assert.equal(length.fieldValues?.quantity, "4");
  assert.equal(length.fieldValues?.length, "2.5");
  assert.equal(length.unitPrice, "8.5");
  assert.equal(length.subtotal, "");
  const piece = togglePearlUnit(length);
  assert.equal(piece.fieldValues?.unit, "颗");
  assert.equal(piece.unitPrice, "1.25");
  assert.equal(piece.fieldValues?.quantity, "4");
  assert.equal(piece.fieldValues?.length, "2.5");
});

test("keeps a custom pearl unit price when switching units", () => {
  const row = pearlRow({
    sourceType: "custom",
    unitPrice: "2.4",
    fieldValues: { unit: "颗", quantity: "3", unitPrice: "2.4", length: "3" },
    referenceSnapshot: undefined,
  });
  const length = togglePearlUnit(row);
  assert.equal(length.fieldValues?.unit, "厘米");
  assert.equal(length.unitPrice, "2.4");
  assert.equal(automaticSubtotal(length, "S925"), "7.2");
});

test("does not use per-piece catalog price as a centimeter rate", () => {
  const row = pearlRow({
    referenceSnapshot: { fields: { 每颗单价: 1.25, 单价: 3 } },
  });
  const length = togglePearlUnit(row);
  assert.equal(length.unitPrice, "");
  assert.equal(automaticSubtotal(length, "S925"), "");
});

test("uses 每颗单价 and 每厘米单价 instead of strand 单价", () => {
  const selected = referenceRowFromRecord({
    businessId: "P-100",
    fields: [
      { label: "新库存SKU", value: "PP1-4A-5-6" },
      { label: "商品名", value: "淡水珍珠 6mm" },
      { label: "整条单价", value: "30" },
      { label: "每颗单价", value: "0.676470588" },
      { label: "每厘米单价", value: "0.884615385" },
    ],
    images: [],
  }, "珍珠费", "S925");
  assert.equal(selected.fieldValues?.unit, "颗");
  assert.equal(selected.quantity, "1");
  assert.equal(selected.unitPrice, "0.68");
  assert.equal(selected.fieldValues?.每颗单价, "0.68");
  assert.equal(selected.fieldValues?.每厘米单价, "0.88");
  const length = togglePearlUnit({
    ...selected,
    fieldValues: { ...selected.fieldValues, length: "2" },
  });
  assert.equal(length.fieldValues?.unit, "厘米");
  assert.equal(length.unitPrice, "0.88");
  assert.equal(automaticSubtotal(length, "S925"), "1.76");
  const withoutSnapshot = togglePearlUnit({
    ...selected,
    referenceSnapshot: undefined,
    fieldValues: { ...selected.fieldValues, length: "2" },
  });
  assert.equal(withoutSnapshot.unitPrice, "0.88");
});

test("does not fill pearl unit price from strand 单价", () => {
  const selected = referenceRowFromRecord({
    businessId: "P-100",
    fields: [
      { label: "新库存SKU", value: "P-100" },
      { label: "商品名", value: "淡水珍珠 6mm" },
      { label: "整条单价", value: "30" },
    ],
    images: [],
  }, "珍珠费", "S925");
  assert.equal(selected.unitPrice, "");
  const length = togglePearlUnit({
    ...selected,
    fieldValues: { ...selected.fieldValues, length: "2" },
    referenceSnapshot: { fields: { 单价: 30 } },
  });
  assert.equal(length.unitPrice, "");
  assert.equal(automaticSubtotal(length, "S925"), "");
});
