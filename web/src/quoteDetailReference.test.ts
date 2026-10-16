import assert from "node:assert/strict";
import test from "node:test";
import {
  displayAuxiliaryInfo,
  normalizeLoadedRow,
  pickerColumnFiltersForRow,
  referenceFieldValues,
  referenceTextFieldValues,
} from "./quote-detail-reference-formatters";
import { applyReferencePickerSelection } from "./quote-detail-reference";
import type { DetailRow } from "./quote-detail-model";

test("normalizes reference aliases and chain units", () => {
  const values = referenceFieldValues({
    businessId: "chain-1",
    fields: [
      { label: "单位重量(g)", value: "2" },
      { label: "一米单价", value: "100" },
      { label: "单位", value: "厘米" },
    ],
    images: [],
  });
  assert.deepEqual(values, { unitWeight: "2.000", unitFee: "100", unit: "cm" });
  assert.deepEqual(referenceTextFieldValues("链条规格：2mm；单位：cm"), { unit: "cm" });
});

test("converts copper chain snapshot values and keeps normalized length", () => {
  const row: DetailRow = {
    id: "row-1",
    groupKey: "链条明细",
    sourceType: "reference",
    auxiliaryInfo: "链条规格：2mm；不足米长度：30cm",
    unitPrice: "",
    quantity: "",
    subtotal: "",
    note: "",
    fieldValues: { length: "识别补充：30cm" },
    referenceSnapshot: {
      fields: {
        "单位重量(g)": "2",
        一米单价: "100",
        单位: "厘米",
        链条名称: "铜链",
      },
    },
  };
  const normalized = normalizeLoadedRow(row, "铜");
  assert.equal(normalized.fieldValues?.unit, "cm");
  assert.equal(normalized.fieldValues?.unitWeight, "200");
  assert.equal(normalized.fieldValues?.unitFee, "10000");
  assert.equal(normalized.fieldValues?.length, "30");
});

test("converts catalog meter rates to per-inch when the wearing unit is inch", () => {
  const row: DetailRow = {
    id: "row-inch",
    groupKey: "链条明细",
    sourceType: "reference",
    auxiliaryInfo: "链条名称：软金龙",
    unitPrice: "",
    quantity: "",
    subtotal: "",
    note: "",
    fieldValues: { length: "16", unit: "inch" },
    referenceSnapshot: {
      fields: {
        "单位重量(g)": "7.69",
        "单位工费(CNY)": "7.69",
        单位: "米",
        链条名称: "软金龙",
      },
    },
  };
  const normalized = normalizeLoadedRow(row, "S925");
  assert.equal(normalized.fieldValues?.unit, "inch");
  assert.equal(normalized.fieldValues?.length, "16");
  assert.equal(normalized.fieldValues?.unitWeight, "0.195326");
  assert.equal(normalized.fieldValues?.unitFee, "0.195326");
});

test("rewrites legacy chain unit m and length 50 to wearing cm", () => {
  const row: DetailRow = {
    id: "row-2",
    groupKey: "链条明细",
    sourceType: "custom",
    auxiliaryInfo: "链条名称：软金龙",
    unitPrice: "",
    quantity: "",
    subtotal: "",
    note: "",
    fieldValues: { unitFee: "7.69", length: "50", unit: "m" },
  };
  const normalized = normalizeLoadedRow(row, "S925");
  assert.equal(normalized.fieldValues?.unit, "cm");
  assert.equal(normalized.fieldValues?.length, "50");
  assert.equal(normalized.fieldValues?.unitFee, "7.69");
});

test("maps stone-chain 工费(CNY) to unitPrice", () => {
  const values = referenceFieldValues({
    businessId: "SWLGF-0002",
    fields: [
      { label: "石头材质", value: "锆石" },
      { label: "工费(CNY)", value: "30.45" },
      { label: "石头粒数", value: "72" },
    ],
    images: [],
  });
  assert.equal(values.unitPrice, "30.45");
});

test("pre-filters 配件明细 replace picker with stored 配件规格(mm)", () => {
  assert.deepEqual(pickerColumnFiltersForRow({
    id: "accessory-row",
    groupKey: "配件明细",
    sourceType: "reference",
    auxiliaryInfo: "配件SKU：（LC03）龙虾扣",
    unitPrice: "1",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { 配件SKU: ["（LC03）龙虾扣"], "配件规格(mm)": "7.5*4.5*2.4" },
    },
  }, "S925"), [
    { field: "配件SKU", values: ["（LC03）龙虾扣"] },
    { field: "配件规格", values: ["7.5*4.5*2.4"] },
  ]);
});

test("pre-filters 链条电镀费 replace picker with stored 链条规格(mm)", () => {
  assert.deepEqual(pickerColumnFiltersForRow({
    id: "chain-plating-row",
    groupKey: "链条电镀费",
    sourceType: "reference",
    auxiliaryInfo: "链条名称：长方十字链；电镀要求：厚银+白金",
    unitPrice: "15",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { 链条名称: ["长方十字链"], "链条规格(mm)": "4.5*12*0.6", 电镀要求: ["厚银+白金"], 库存SKU: "SC41-P-16" },
    },
  }, "S925"), [
    { field: "链条名称", values: ["长方十字链"] },
    { field: "链条规格", values: ["4.5*12*0.6"] },
    { field: "电镀要求", values: ["厚银+白金"] },
    { field: "库存SKU", values: ["SC41-P-16"] },
  ]);
});

test("pre-filters 胚底费 replace picker with stored 规格(g)", () => {
  assert.deepEqual(pickerColumnFiltersForRow({
    id: "base-fee-row",
    groupKey: "胚底费",
    sourceType: "reference",
    auxiliaryInfo: "",
    unitPrice: "50",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { "规格(g)": "重量0.3-0.4", 金属材质: ["18K"], 款式: ["吊坠"] },
    },
  }, "18K"), [
    { field: "规格", values: ["重量0.3-0.4"] },
  ]);
});

test("pre-filters 版费 replace picker with stored 规格(g&pcs)", () => {
  assert.deepEqual(pickerColumnFiltersForRow({
    id: "plate-fee-row",
    groupKey: "版费",
    sourceType: "reference",
    auxiliaryInfo: "",
    unitPrice: "250",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { "规格(g&pcs)": "倒模重量0(含)-4(含)石头数量0(含)-30不含", 款式: ["吊坠"] },
    },
  }, "S925"), [
    { field: "规格", values: ["倒模重量0(含)-4(含)石头数量0(含)-30不含"] },
  ]);
});

test("pre-filters 石位链工费 replace picker with stored 石头尺寸(mm)", () => {
  assert.deepEqual(pickerColumnFiltersForRow({
    id: "stone-chain-row",
    groupKey: "石位链工费",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：锆石；石头形状：圆形；石头等级：5A；品质要求：普通品质",
    unitPrice: "42.89",
    quantity: "1",
    subtotal: "",
    note: "反算",
    referenceSnapshot: {
      fields: {
        石头材质: ["锆石"],
        石头形状: ["圆形"],
        石头等级: ["5A"],
        品质要求: ["普通品质"],
        "石头尺寸(mm)": "2",
        "长度(inch)": "8.5",
        石头粒数: 95,
      },
    },
  }, "S925"), [
    { field: "石头材质", values: ["锆石"] },
    { field: "石头形状", values: ["圆形"] },
    { field: "石头等级", values: ["5A"] },
    { field: "品质要求", values: ["普通品质"] },
    { field: "石头尺寸", values: ["2"] },
  ]);
});

test("maps stone-chain snapshot 规格 to 石头尺寸", () => {
  const info = displayAuxiliaryInfo({
    id: "stone-chain-spec",
    groupKey: "石位链工费",
    sourceType: "reference",
    auxiliaryInfo: "",
    unitPrice: "30.45",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { 石头材质: ["锆石"], 规格: "3" },
    },
  }, "S925");
  assert.equal(info.includes("石头尺寸：3mm"), true);
  assert.equal(/(^|[；\n])规格：3/.test(info), false);
});

test("shows stone-chain catalog length as 长度(inch)", () => {
  const row: DetailRow = {
    id: "stone-chain-1",
    groupKey: "石位链工费",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：锆石；长度：7.5；石头粒数：62",
    unitPrice: "32.98",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { 石头材质: ["锆石"], 长度: 7.5, 石头粒数: 62, "工费(CNY)": 32.98 },
    },
  };
  const info = displayAuxiliaryInfo(row, "S925");
  assert.equal(info.includes("长度(inch)：7.5"), true);
  assert.equal(/(^|[；\n])长度：7\.5/.test(info), false);
});

test("reads zircon stone snapshot arrays as 石头规格 and 石头颜色", () => {
  const row: DetailRow = {
    id: "stone-zircon-1",
    groupKey: "石头明细",
    sourceType: "reference",
    referenceBusinessId: "ST-00001",
    auxiliaryInfo: "石头材质：锆石；石头形状：长方倒角车平；规格：1.5*3mm；石头等级：5A；颜色：白色",
    unitPrice: "0.05",
    quantity: "1",
    subtotal: "50",
    note: "",
    fieldValues: { unitPrice: "0.05", subtotal: "50" },
    referenceSnapshot: {
      fields: {
        石头材质: ["锆石"],
        石头形状: ["长方倒角车平"],
        规格: "1.5*3",
        石头等级: ["5A"],
        颜色: ["白色"],
        "单价(CNY)": 0.05,
        "石头重量(ct)": null,
      },
    },
  };
  const normalized = normalizeLoadedRow(row, "S925");
  const info = displayAuxiliaryInfo(normalized, "S925");
  assert.equal(info.includes("石头材质：锆石"), true);
  assert.equal(info.includes("石头形状：长方倒角车平"), true);
  assert.equal(info.includes("石头规格：1.5*3mm"), true);
  assert.equal(info.includes("石头等级：5A"), true);
  assert.equal(info.includes("石头颜色：白色"), true);
  assert.equal(/(^|[；\n])规格：/.test(info), false);
  assert.equal(/(^|[；\n])颜色：/.test(info), false);
  assert.equal(info.includes("石头尺寸"), false);
  assert.equal(normalized.auxiliaryInfo.includes("锆石"), true);
});

test("merges stored stone labels with snapshot spec", () => {
  const row: DetailRow = {
    id: "stone-fallback-1",
    groupKey: "石头明细",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：锆石；石头形状：圆形；规格：1.5*3mm；石头等级：5A；颜色：白色",
    unitPrice: "0.04",
    quantity: "20",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { 规格: "2" },
    },
  };
  const info = displayAuxiliaryInfo(normalizeLoadedRow(row, "S925"), "S925");
  assert.equal(info.includes("石头材质：锆石"), true);
  assert.equal(info.includes("石头规格：2mm"), true);
  assert.equal(info.includes("1.5*3"), false);
});

test("keeps plate-fee 规格(g&pcs) from catalog snapshots", () => {
  const spec = "倒模重量0(含)-4(含)石头数量0(含)-30不含";
  const fromSnapshot = displayAuxiliaryInfo({
    id: "plate-snapshot",
    groupKey: "版费",
    sourceType: "reference",
    auxiliaryInfo: "",
    unitPrice: "250",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { "规格(g&pcs)": spec, "版费(CNY)": 250, 款式: ["戒指"] },
    },
  }, "S925");
  assert.equal(fromSnapshot, `规格：${spec}`);
  assert.equal(fromSnapshot.includes("mm"), false);

  const fromPicker = displayAuxiliaryInfo({
    id: "plate-picker",
    groupKey: "版费",
    sourceType: "reference",
    auxiliaryInfo: `款式：戒指；规格(g&pcs)：${spec}；版费(CNY)：250`,
    unitPrice: "250",
    quantity: "1",
    subtotal: "",
    note: "",
  }, "S925");
  assert.equal(fromPicker, `规格：${spec}`);
});

test("shows 倒模电镀费 规格 from 规格(mm&g)", () => {
  const spec = "尺寸5-9mm0.5-0.8g";
  const fromSnapshot = displayAuxiliaryInfo({
    id: "plating-snapshot",
    groupKey: "倒模电镀费",
    sourceType: "reference",
    auxiliaryInfo: "电镀要求：厚银+白金",
    unitPrice: "2",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { "规格(mm&g)": spec, 电镀要求: ["厚银+白金"], 款式: ["吊坠"], "单价(CNY)": 2 },
    },
  }, "S925");
  assert.equal(fromSnapshot, `规格：${spec}\n电镀要求：厚银+白金`);
  assert.equal(fromSnapshot.includes("gmm"), false);

  const fromPicker = displayAuxiliaryInfo({
    id: "plating-picker",
    groupKey: "倒模电镀费",
    sourceType: "reference",
    auxiliaryInfo: `款式：吊坠；单价(CNY)：2；电镀要求：厚银+白金；规格(mm&g)：${spec}`,
    unitPrice: "2",
    quantity: "1",
    subtotal: "",
    note: "",
  }, "S925");
  assert.equal(fromPicker, `规格：${spec}\n电镀要求：厚银+白金`);
});

test("pre-filters 倒模电镀费 replace picker with stored 规格(mm&g)", () => {
  assert.deepEqual(pickerColumnFiltersForRow({
    id: "plating-row",
    groupKey: "倒模电镀费",
    sourceType: "reference",
    auxiliaryInfo: "电镀要求：厚银+白金",
    unitPrice: "2",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { "规格(mm&g)": "尺寸5-9mm0.5-0.8g", 电镀要求: ["厚银+白金"] },
    },
  }, "S925"), [
    { field: "规格", values: ["尺寸5-9mm0.5-0.8g"] },
    { field: "电镀要求", values: ["厚银+白金"] },
  ]);
});

test("keeps polish-fee 规格 from snapshot arrays", () => {
  const info = displayAuxiliaryInfo({
    id: "polish-1",
    groupKey: "执抛费",
    sourceType: "reference",
    auxiliaryInfo: "",
    unitPrice: "2.5",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { 品质要求: ["普通品质"], 规格: "大" },
    },
  }, "S925");
  assert.equal(info.includes("品质要求：普通品质"), true);
  assert.equal(info.includes("规格：大"), true);
  assert.equal(info.includes("石头尺寸"), false);
});

test("shows 执抛费 规格 from 规格(mm&g)", () => {
  const spec = "宽度5-8mm0.8-1.2g";
  const fromSnapshot = displayAuxiliaryInfo({
    id: "polish-snapshot",
    groupKey: "执抛费",
    sourceType: "reference",
    auxiliaryInfo: "品质要求：普通品质",
    unitPrice: "1.5",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { "规格(mm&g)": spec, 品质要求: ["普通品质"], 款式: ["耳钉"], "单价(CNY)": 1.5 },
    },
  }, "S925");
  assert.equal(fromSnapshot, `品质要求：普通品质\n规格：${spec}`);
  assert.equal(fromSnapshot.includes("gmm"), false);

  const fromPicker = displayAuxiliaryInfo({
    id: "polish-picker",
    groupKey: "执抛费",
    sourceType: "reference",
    auxiliaryInfo: `款式：耳钉；单价(CNY)：1.5；品质要求：普通品质；规格(mm&g)：${spec}`,
    unitPrice: "1.5",
    quantity: "1",
    subtotal: "",
    note: "",
  }, "S925");
  assert.equal(fromPicker, `品质要求：普通品质\n规格：${spec}`);
});

test("pre-filters 执抛费 replace picker with stored 规格(mm&g)", () => {
  assert.deepEqual(pickerColumnFiltersForRow({
    id: "polish-row",
    groupKey: "执抛费",
    sourceType: "reference",
    auxiliaryInfo: "品质要求：普通品质",
    unitPrice: "1.5",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: { "规格(mm&g)": "宽度5-8mm0.8-1.2g", 品质要求: ["普通品质"] },
    },
  }, "S925"), [
    { field: "品质要求", values: ["普通品质"] },
    { field: "规格", values: ["宽度5-8mm0.8-1.2g"] },
  ]);
});

test("shows 镶工费 石头规格 from 石头规格(mm)", () => {
  const fromSnapshot = displayAuxiliaryInfo({
    id: "setting-snapshot",
    groupKey: "镶工费",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：锆石；石头形状：圆形尖底；石头等级：3A；镶石方式：蜡镶",
    unitPrice: "0.12",
    quantity: "20",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: {
        石头材质: ["锆石"],
        石头形状: ["圆形尖底"],
        石头等级: ["3A"],
        "石头规格(mm)": "1.5",
        镶石方式: ["蜡镶"],
        "单价(CNY)": 0.12,
      },
    },
  }, "S925");
  assert.equal(fromSnapshot, "石头材质：锆石\n石头形状：圆形尖底\n石头等级：3A\n石头规格：1.5mm\n镶石方式：蜡镶");

  const fromPicker = displayAuxiliaryInfo({
    id: "setting-picker",
    groupKey: "镶工费",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：锆石；石头形状：心形；石头等级：3A；石头规格(mm)：4*4；镶石方式：蜡镶；单价(CNY)：0.3",
    unitPrice: "0.3",
    quantity: "1",
    subtotal: "",
    note: "",
  }, "S925");
  assert.equal(fromPicker, "石头材质：锆石\n石头形状：心形\n石头等级：3A\n石头规格：4*4mm\n镶石方式：蜡镶");
});

test("pre-filters 镶工费 replace picker with stored 石头规格(mm)", () => {
  assert.deepEqual(pickerColumnFiltersForRow({
    id: "setting-row",
    groupKey: "镶工费",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：锆石；石头形状：圆形尖底；石头等级：3A；镶石方式：蜡镶",
    unitPrice: "0.12",
    quantity: "20",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: {
        石头材质: ["锆石"],
        石头形状: ["圆形尖底"],
        石头等级: ["3A"],
        "石头规格(mm)": "1.5",
        镶石方式: ["蜡镶"],
      },
    },
  }, "S925"), [
    { field: "石头材质", values: ["锆石"] },
    { field: "石头形状", values: ["圆形尖底"] },
    { field: "石头等级", values: ["3A"] },
    { field: "石头规格", values: ["1.5"] },
    { field: "镶石方式", values: ["蜡镶"] },
  ]);
});

test("builds replace-picker column filters from stone auxiliary info", () => {
  const row: DetailRow = {
    id: "stone-moissanite-1",
    groupKey: "石头明细",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：莫桑；石头形状：椭圆形；规格：5*7mm；石头等级：6A；颜色：白色",
    unitPrice: "9",
    quantity: "1",
    subtotal: "",
    note: "不要筛备注",
    referenceSnapshot: {
      fields: {
        石头材质: ["莫桑"],
        石头形状: ["椭圆形"],
        规格: "5*7",
        石头等级: ["6A"],
        颜色: ["白色"],
        "单价(CNY)": 9,
        备注: "内部备注",
      },
    },
  };
  assert.deepEqual(pickerColumnFiltersForRow(row, "S925"), [
    { field: "石头材质", values: ["莫桑"] },
    { field: "石头形状", values: ["椭圆形"] },
    { field: "石头规格", values: ["5*7"] },
    { field: "石头等级", values: ["6A"] },
    { field: "石头颜色", values: ["白色"] },
  ]);
});

test("strips display-only mm from specification picker filters", () => {
  assert.deepEqual(pickerColumnFiltersForRow({
    id: "stone-zircon-810",
    groupKey: "石头明细",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：锆石；石头形状：蛋形/椭圆形；规格：8*10mm；石头等级：5A；颜色：石榴红色",
    unitPrice: "2.05",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: {
        石头材质: ["锆石"],
        石头形状: ["蛋形/椭圆形"],
        规格: "8*10",
        石头等级: ["5A"],
        颜色: ["石榴红色"],
      },
    },
  }, "S925"), [
    { field: "石头材质", values: ["锆石"] },
    { field: "石头形状", values: ["蛋形/椭圆形"] },
    { field: "石头规格", values: ["8*10"] },
    { field: "石头等级", values: ["5A"] },
    { field: "石头颜色", values: ["石榴红色"] },
  ]);
});

test("does not pre-filter a custom row without labeled auxiliary fields", () => {
  assert.deepEqual(pickerColumnFiltersForRow({
    id: "custom-1",
    groupKey: "石头明细",
    sourceType: "custom",
    auxiliaryInfo: "客户指定石头",
    unitPrice: "",
    quantity: "1",
    subtotal: "",
    note: "",
  }, "S925"), []);
});

test("formats pearl SKU fields as separate display lines", () => {
  assert.equal(
    displayAuxiliaryInfo({
      id: "pearl-1",
      groupKey: "珍珠费",
      sourceType: "custom",
      auxiliaryInfo: "新库存SKU：SKU-1；商品名：珍珠",
      unitPrice: "",
      quantity: "1",
      subtotal: "",
      note: "",
    }, "S925"),
    "新库存SKU：SKU-1\n商品名：珍珠",
  );
});

test("defaults loaded pearl rows to 颗 and quantity 1", () => {
  const historical = normalizeLoadedRow({
    id: "pearl-old",
    groupKey: "珍珠费",
    sourceType: "custom",
    auxiliaryInfo: "商品名：淡水珍珠",
    unitPrice: "8",
    quantity: "",
    subtotal: "",
    note: "",
  }, "S925");
  assert.equal(historical.fieldValues?.unit, "颗");
  assert.equal(historical.fieldValues?.quantity, "1");
  assert.equal(historical.fieldValues?.unitPrice, "8");

  const strandOnly = normalizeLoadedRow({
    id: "pearl-ref-strand",
    groupKey: "珍珠费",
    sourceType: "reference",
    auxiliaryInfo: "",
    unitPrice: "",
    quantity: "",
    subtotal: "",
    note: "",
    referenceSnapshot: { fields: { 新库存SKU: "P-100", 单价: 30 } },
  }, "S925");
  assert.equal(strandOnly.fieldValues?.unit, "颗");
  assert.equal(strandOnly.fieldValues?.quantity, "1");
  assert.equal(strandOnly.unitPrice, "");

  const reference = normalizeLoadedRow({
    id: "pearl-ref",
    groupKey: "珍珠费",
    sourceType: "reference",
    auxiliaryInfo: "",
    unitPrice: "",
    quantity: "",
    subtotal: "",
    note: "",
    referenceSnapshot: { fields: { 新库存SKU: "P-100", 单价: 30, 每颗单价: 0.676470588 } },
  }, "S925");
  assert.equal(reference.fieldValues?.unit, "颗");
  assert.equal(reference.fieldValues?.quantity, "1");
  assert.equal(reference.unitPrice, "0.68");
});

test("appends multiple reference picker records and replaces one existing row", () => {
  const current: DetailRow[] = [{
    id: "stone-1",
    groupKey: "石头明细",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：莫桑",
    unitPrice: "16",
    quantity: "1",
    subtotal: "",
    note: "原备注",
  }];
  const added = applyReferencePickerSelection(current, [
    { businessId: "ST-2", fields: [{ label: "石头材质", value: "莫桑" }, { label: "石头规格", value: "1.5*2.5" }], images: [] },
    { businessId: "ST-3", fields: [{ label: "石头材质", value: "莫桑" }, { label: "石头规格", value: "1.5*3" }], images: [] },
  ], "石头明细", "S925");
  assert.equal(added.length, 3);
  assert.equal(added[0]?.id, "stone-1");
  assert.equal(added[1]?.referenceBusinessId, "ST-2");
  assert.equal(added[2]?.referenceBusinessId, "ST-3");
  assert.notEqual(added[1]?.id, added[2]?.id);

  const replaced = applyReferencePickerSelection(current, [
    { businessId: "ST-9", fields: [{ label: "石头材质", value: "锆石" }], images: [] },
  ], "石头明细", "S925", "stone-1");
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0]?.id, "stone-1");
  assert.equal(replaced[0]?.referenceBusinessId, "ST-9");
  assert.equal(replaced[0]?.note, "原备注");
  assert.deepEqual(applyReferencePickerSelection(current, [], "石头明细", "S925"), current);
});
