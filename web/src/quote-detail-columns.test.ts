import assert from "node:assert/strict";
import test from "node:test";
import { columnsFor, DETAIL_REPLACE_COLUMN_WIDTH, detailColumnWidth, detailGroupTableMinWidth } from "./quote-detail-columns";
import { displayQuoteUnitLabel, type DetailRow } from "./quote-detail-model";
import { normalizeLoadedRow } from "./quote-detail-reference-formatters";
import { salesColumns } from "./sales-quote-view";

const goldChain: DetailRow = {
  id: "gold-chain",
  groupKey: "链条明细",
  sourceType: "reference",
  auxiliaryInfo: "",
  unitPrice: "",
  quantity: "",
  subtotal: "",
  note: "",
};

const accessoryRow: DetailRow = {
  ...goldChain,
  id: "accessory",
  groupKey: "配件明细",
};

test("keeps stock marker read-only and gives short fields compact widths", () => {
  const columns = columnsFor("链条明细", "18K", goldChain);
  const stock = columns.find((column) => column.key === "stock");
  const length = columns.find((column) => column.key === "length");

  assert.equal(stock?.editable, false);
  assert.equal(detailColumnWidth(stock!), 84);
  assert.equal(detailColumnWidth(length!), 120);
  assert.ok(detailColumnWidth(stock!) < detailColumnWidth({ key: "note", label: "备注", editable: true }));
});

test("plate-fee columns use subtotal instead of a dedicated fee amount", () => {
  const row: DetailRow = {
    ...goldChain,
    id: "plate-fee",
    groupKey: "版费",
  };
  const columns = columnsFor("版费", "S925", row);
  assert.deepEqual(columns.map((column) => [column.key, column.label, column.editable]), [
    ["subtotal", "小计", true],
    ["note", "明细费用备注", true],
  ]);
});

test("gold chain and accessory columns omit subtotal", () => {
  const goldChainColumns = columnsFor("链条明细", "9K", goldChain);
  const goldAccessoryColumns = columnsFor("配件明细", "18K", accessoryRow);
  const silverChainColumns = columnsFor("链条明细", "S925", goldChain);
  const silverAccessoryColumns = columnsFor("配件明细", "S925", accessoryRow);

  assert.deepEqual(goldChainColumns.map((column) => column.key), ["stock", "unitWeight", "unit", "length", "note"]);
  assert.deepEqual(goldAccessoryColumns.map((column) => column.key), ["stock", "unitWeight", "unit", "quantity", "note"]);
  assert.equal(silverChainColumns.some((column) => column.key === "subtotal"), true);
  assert.equal(silverAccessoryColumns.some((column) => column.key === "subtotal"), true);
});

test("custom stone with unlabeled 锆石 in auxiliary info uses zircon columns", () => {
  const row: DetailRow = {
    id: "custom-zircon",
    groupKey: "石头明细",
    sourceType: "custom",
    auxiliaryInfo: "锆石 圆形 2mm",
    unitPrice: "2.5",
    quantity: "2",
    subtotal: "5",
    note: "",
  };
  const columns = columnsFor("石头明细", "S925", row);
  assert.deepEqual(columns.map((column) => column.key), ["unitPrice", "quantity", "subtotal", "note"]);
});

test("custom stone without 锆石 in auxiliary info keeps other-stone columns", () => {
  const row: DetailRow = {
    id: "custom-other",
    groupKey: "石头明细",
    sourceType: "custom",
    auxiliaryInfo: "自定义明细",
    unitPrice: "2.5",
    quantity: "2",
    subtotal: "5",
    note: "",
  };
  const columns = columnsFor("石头明细", "S925", row);
  assert.equal(columns.some((column) => column.key === "stoneWeight"), true);
});

test("zircon stone rows omit stone weight after snapshot arrays are normalized", () => {
  const zircon: DetailRow = {
    id: "zircon-1",
    groupKey: "石头明细",
    sourceType: "reference",
    auxiliaryInfo: "",
    unitPrice: "0.05",
    quantity: "1",
    subtotal: "",
    note: "",
    referenceSnapshot: {
      fields: {
        石头材质: ["锆石"],
        石头形状: ["长方倒角车平"],
        规格: "1.5*3",
        石头等级: ["5A"],
        颜色: ["白色"],
        "石头重量(ct)": null,
      },
    },
  };
  const columns = columnsFor("石头明细", "S925", normalizeLoadedRow(zircon, "S925"));
  assert.deepEqual(columns.map((column) => column.key), ["unitPrice", "quantity", "subtotal", "note"]);
});

test("unit column is wide enough for the cm/inch toggle", () => {
  assert.equal(detailColumnWidth({ key: "unit", label: "单位", editable: true }), 140);
  assert.equal(detailColumnWidth({ key: "length", label: "长度", editable: true }), 120);
});

test("detail unit toggles display uppercase English labels", () => {
  assert.equal(displayQuoteUnitLabel("颗"), "PCS");
  assert.equal(displayQuoteUnitLabel("厘米"), "CM");
  assert.equal(displayQuoteUnitLabel("ct"), "CT");
  assert.equal(displayQuoteUnitLabel("pcs"), "PCS");
  assert.equal(displayQuoteUnitLabel("cm"), "CM");
  assert.equal(displayQuoteUnitLabel("inch"), "INCH");
  assert.equal(displayQuoteUnitLabel("套"), "套");
});

test("length and quantity share a width so stacked chain and accessory columns align", () => {
  assert.equal(
    detailColumnWidth({ key: "length", label: "长度", editable: true }),
    detailColumnWidth({ key: "quantity", label: "数量", editable: true }),
  );
  const chain = salesColumns("链条明细", columnsFor("链条明细", "S925", goldChain));
  const accessory = salesColumns("配件明细", columnsFor("配件明细", "S925", accessoryRow));
  const tableOptions = { showAuxiliary: true, hasImage: true, hasActions: true, canReplace: true } as const;
  assert.equal(
    detailGroupTableMinWidth({ ...tableOptions, columns: chain }),
    detailGroupTableMinWidth({ ...tableOptions, columns: accessory }),
  );
  assert.equal(
    detailGroupTableMinWidth({ ...tableOptions, columns: chain })
      - detailGroupTableMinWidth({ ...tableOptions, canReplace: false, columns: chain }),
    DETAIL_REPLACE_COLUMN_WIDTH,
  );
});

function cultivatedDiamond(unit = "ct"): DetailRow {
  return {
    id: "lab-diamond",
    groupKey: "石头明细",
    sourceType: "reference",
    auxiliaryInfo: "石头材质：培育钻；石头形状：梨形；规格：3*4mm；颜色：白色",
    unitPrice: "500",
    quantity: "8",
    subtotal: "",
    note: "",
    fieldValues: { unit, unitPrice: "500", stoneWeight: "0.3", quantity: "8" },
    referenceSnapshot: { fields: { 石头材质: ["培育钻"], "石头重量(ct)": 0.3, "单价(CNY)": 500 } },
  };
}

test("cultivated diamond CT rows let the quoter edit stone weight", () => {
  const ct = columnsFor("石头明细", "S925", cultivatedDiamond("ct"));
  assert.deepEqual(ct.map((column) => [column.key, column.editable]), [
    ["unit", true],
    ["unitPrice", true],
    ["stoneWeight", true],
    ["quantity", true],
    ["subtotal", true],
    ["note", true],
  ]);
  const pcs = columnsFor("石头明细", "S925", cultivatedDiamond("pcs"));
  assert.equal(pcs.find((column) => column.key === "stoneWeight")?.editable, false);
  const natural = columnsFor("石头明细", "S925", {
    ...cultivatedDiamond(),
    id: "natural-diamond",
    auxiliaryInfo: "石头材质：天然钻",
  });
  assert.equal(natural.find((column) => column.key === "stoneWeight")?.editable, true);
  const moissanite = columnsFor("石头明细", "S925", {
    ...cultivatedDiamond(),
    id: "moissanite",
    auxiliaryInfo: "石头材质：莫桑",
    fieldValues: { unitPrice: "9", stoneWeight: "1", loss: "1.1", quantity: "1" },
  });
  assert.equal(moissanite.find((column) => column.key === "stoneWeight")?.editable, false);
  const sales = salesColumns("石头明细", ct);
  assert.deepEqual(sales.map((column) => [column.key, column.editable]), [
    ["unit", true],
    ["unitPrice", false],
    ["stoneWeight", false],
    ["quantity", true],
    ["subtotal", false],
    ["note", false],
  ]);
});

test("pearl columns expose unit toggle plus quantity and length", () => {
  const piece: DetailRow = {
    ...goldChain,
    id: "pearl-piece",
    groupKey: "珍珠费",
    quantity: "1",
    fieldValues: { unit: "颗", quantity: "1" },
  };
  const pieceColumns = columnsFor("珍珠费", "S925", piece);
  assert.deepEqual(pieceColumns.map((column) => [column.key, column.editable]), [
    ["unitPrice", true],
    ["unit", true],
    ["quantity", true],
    ["length", false],
    ["subtotal", true],
    ["note", true],
  ]);
  const lengthColumns = columnsFor("珍珠费", "S925", {
    ...piece,
    fieldValues: { unit: "厘米", length: "2.5" },
  });
  assert.equal(lengthColumns.find((column) => column.key === "quantity")?.editable, false);
  assert.equal(lengthColumns.find((column) => column.key === "length")?.editable, true);
  const sales = salesColumns("珍珠费", pieceColumns);
  assert.deepEqual(sales.map((column) => [column.key, column.editable]), [
    ["unitPrice", false],
    ["unit", true],
    ["quantity", true],
    ["length", false],
    ["subtotal", false],
    ["note", false],
  ]);
});

test("catalog 基础工费 and 补口费 only show subtotal and note", () => {
  const row: DetailRow = {
    id: "labor",
    groupKey: "基础工费",
    sourceType: "custom",
    auxiliaryInfo: "",
    unitPrice: "",
    quantity: "1",
    subtotal: "22.75",
    note: "",
  };
  assert.deepEqual(columnsFor("基础工费", "14K", row).map((column) => column.key), ["subtotal", "note"]);
  assert.deepEqual(columnsFor("补口费", "14K", { ...row, groupKey: "补口费" }).map((column) => column.key), ["subtotal", "note"]);
});
