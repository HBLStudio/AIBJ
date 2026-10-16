import assert from "node:assert/strict";
import test from "node:test";
import type { Column } from "./quote-detail-model";
import { isQuoterQuoteView, isSalesQuoteView, salesColumns } from "./sales-quote-view";

const stoneColumns: Column[] = [
  { key: "unitPrice", label: "单价", editable: true },
  { key: "quantity", label: "数量", editable: true },
  { key: "subtotal", label: "小计", editable: true },
  { key: "note", label: "备注", editable: true },
];

const chainColumns: Column[] = [
  { key: "unitWeight", label: "单位重量", editable: false },
  { key: "unitFee", label: "单位工费", editable: false },
  { key: "unit", label: "单位", editable: true },
  { key: "length", label: "长度", editable: true },
  { key: "subtotal", label: "小计", editable: true },
  { key: "note", label: "备注", editable: true },
];

test("sales detail columns match quoter visibility and keep existing edit keys", () => {
  const stone = salesColumns("石头明细", stoneColumns);
  assert.deepEqual(stone.map((column) => column.key), ["unitPrice", "quantity", "subtotal", "note"]);
  assert.deepEqual(stone.map((column) => column.editable), [false, true, false, false]);

  const chain = salesColumns("链条明细", chainColumns);
  assert.deepEqual(chain.map((column) => column.key), ["unitWeight", "unitFee", "unit", "length", "subtotal", "note"]);
  assert.deepEqual(chain.map((column) => column.editable), [false, false, true, true, false, false]);

  const accessory = salesColumns("配件明细", [
    { key: "unitWeight", label: "单位重量", editable: false },
    { key: "unit", label: "单位", editable: false },
    { key: "unitFee", label: "单位工费", editable: false },
    { key: "quantity", label: "数量", editable: true },
    { key: "subtotal", label: "小计", editable: true },
    { key: "note", label: "备注", editable: true },
  ]);
  assert.deepEqual(accessory.map((column) => [column.key, column.editable]), [
    ["unitWeight", false],
    ["unit", false],
    ["unitFee", false],
    ["quantity", true],
    ["subtotal", false],
    ["note", false],
  ]);
});

test("sales columns never grant edit rights the quoter column itself forbids", () => {
  const lockedQuantity = salesColumns("石头明细", [
    { key: "quantity", label: "数量", editable: false },
    { key: "unitPrice", label: "单价", editable: true },
  ]);
  assert.deepEqual(lockedQuantity.map((column) => [column.key, column.editable]), [
    ["quantity", false],
    ["unitPrice", false],
  ]);
});

test("dual sales and quoter uses the quoter detail view so they can mark quoter notes", () => {
  assert.equal(isSalesQuoteView(["sales"]), true);
  assert.equal(isSalesQuoteView(["sales", "quoter"]), false);
  assert.equal(isQuoterQuoteView(["quoter"]), true);
  assert.equal(isQuoterQuoteView(["sales", "quoter"]), true);
  assert.equal(isQuoterQuoteView(["quoter", "super_admin"]), false);
});

test("sales can edit pearl unit, quantity and length but not price", () => {
  const pearl = salesColumns("珍珠费", [
    { key: "unitPrice", label: "单价", editable: true },
    { key: "unit", label: "单位", editable: true },
    { key: "quantity", label: "数量", editable: true },
    { key: "length", label: "长度", editable: true },
    { key: "subtotal", label: "小计", editable: true },
    { key: "note", label: "备注", editable: true },
  ]);
  assert.deepEqual(pearl.map((column) => [column.key, column.editable]), [
    ["unitPrice", false],
    ["unit", true],
    ["quantity", true],
    ["length", true],
    ["subtotal", false],
    ["note", false],
  ]);
});
