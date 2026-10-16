import assert from "node:assert/strict";
import test from "node:test";
import { laborFeeTotalAmount, laborFeeTotalItems } from "../../shared/labor-fee-total.js";
import { calculateQuoteCost } from "../../shared/quote-calculation.js";

const mixedStoneRows = [
  { groupKey: "倒模费", unitPrice: "1", quantity: "2" },
  { groupKey: "石头明细", auxiliaryInfo: "石头材质：锆石", fieldValues: { unitPrice: "3.2", quantity: "1" } },
  { groupKey: "石头明细", auxiliaryInfo: "石头材质：其他", fieldValues: { unitPrice: "88", quantity: "1" } },
  { groupKey: "石头明细", auxiliaryInfo: "石头材质：莫桑", fieldValues: { unit: "ct", unitPrice: "12", stoneWeight: "1", quantity: "1" } },
  { groupKey: "执抛费", unitPrice: "2.5", quantity: "1" },
  { groupKey: "焊接费", unitPrice: "1.5", quantity: "1" },
  { groupKey: "链条电镀费", unitPrice: "4", quantity: "1" },
  { groupKey: "倒模电镀费", unitPrice: "1", quantity: "1" },
  { groupKey: "其他费", unitPrice: "0.8", quantity: "1" },
  { groupKey: "配件明细", unitPrice: "6", quantity: "1" },
  { groupKey: "镶工费", unitPrice: "2", quantity: "1" },
  { groupKey: "利润", unitPrice: "3", quantity: "1" },
];

test("labor-fee total uses zircon stone cost and keeps procurement on all stones", () => {
  const calculation = calculateQuoteCost("S925", {}, mixedStoneRows);
  assert.equal(calculation.breakdown.石头成本, 103.2);
  assert.equal(calculation.totals.石头成本合计, 103.2);
  const items = Object.fromEntries(laborFeeTotalItems(calculation).map((item) => [item.key, item.amount]));
  assert.equal(items.倒模费, 2);
  assert.equal(items.石头成本, 3.2);
  assert.equal(items.执抛费, 2.5);
  assert.equal(items.焊接费, 1.5);
  assert.equal(items.电镀费, 5);
  assert.equal(items.其他费, 0.8);
  assert.equal(items.胚底费, 0);
  assert.equal(items.半成品工费, 6);
  assert.equal(items.镶工费, 2);
  assert.equal(items.利润, 3);
  assert.equal(items.石位链工费, 0);
  assert.equal(laborFeeTotalAmount(calculation), 26);
});

test("labor-fee total includes stone-chain labor fee", () => {
  const calculation = calculateQuoteCost("S925", { 款式: "石位链-手链" }, [
    { groupKey: "石位链工费", unitPrice: "74", quantity: "1" },
    { groupKey: "镶工费", unitPrice: "3", quantity: "1" },
  ]);
  const items = Object.fromEntries(laborFeeTotalItems(calculation).map((item) => [item.key, item.amount]));
  assert.equal(items.石位链工费, 74);
  assert.equal(items.镶工费, 3);
  assert.equal(laborFeeTotalAmount(calculation), 77);
});

test("labor-fee total does not pick up gold accessory labor", () => {
  const calculation = calculateQuoteCost("10K", { 款式: "套链（链条+吊坠）" }, [
    { groupKey: "配件明细", unitPrice: "2", fieldValues: { quantity: "1" }, subtotal: "2" },
    { groupKey: "镶工费", unitPrice: "3", quantity: "1" },
  ]);
  assert.equal(calculation.breakdown.配件, 0);
  assert.equal(calculation.breakdown.半成品工费, 0);
  assert.equal(calculation.subtotal, 3);
  const items = Object.fromEntries(laborFeeTotalItems(calculation).map((item) => [item.key, item.amount]));
  assert.equal(items.半成品工费, 0);
  assert.equal(items.镶工费, 3);
  assert.equal(laborFeeTotalAmount(calculation), 3);
});

test("labor-fee total includes base fee for gold", () => {
  const calculation = calculateQuoteCost("10K", { 款式: "戒指" }, [
    { groupKey: "胚底费", unitPrice: "11", quantity: "1" },
    { groupKey: "镶工费", unitPrice: "3", quantity: "1" },
  ]);
  const items = Object.fromEntries(laborFeeTotalItems(calculation).map((item) => [item.key, item.amount]));
  assert.equal(items.胚底费, 11);
  assert.equal(items.镶工费, 3);
  assert.equal(laborFeeTotalAmount(calculation), 14);
});

test("labor-fee total does not pick up S925 base fee", () => {
  const calculation = calculateQuoteCost("S925", { 款式: "套链（链条+吊坠）" }, [
    { groupKey: "胚底费", unitPrice: "11", quantity: "1" },
  ]);
  assert.equal(laborFeeTotalItems(calculation).find((item) => item.key === "胚底费")?.amount, 0);
  assert.equal(laborFeeTotalAmount(calculation), 0);
});

test("labor-fee total does not pick up 其他 or 莫桑 when zircon cost is 0", () => {
  const calculation = calculateQuoteCost("S925", {}, [
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：锆石" },
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：其他", fieldValues: { unitPrice: "88", quantity: "1" } },
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：莫桑", fieldValues: { unit: "ct", unitPrice: "12", stoneWeight: "1", quantity: "1" } },
  ]);
  assert.equal(calculation.breakdown.石头成本, 100);
  assert.equal(laborFeeTotalItems(calculation).find((item) => item.key === "石头成本")?.amount, 0);
  assert.equal(laborFeeTotalAmount(calculation), 0);
});

test("labor-fee total treats custom stone as zircon when auxiliary info contains 锆石", () => {
  const calculation = calculateQuoteCost("S925", {}, [
    { groupKey: "石头明细", auxiliaryInfo: "锆石 圆形 2mm", fieldValues: { unitPrice: "2.5", quantity: "2" } },
  ]);
  assert.equal(calculation.breakdown.石头成本, 5);
  assert.equal(laborFeeTotalItems(calculation).find((item) => item.key === "石头成本")?.amount, 5);
  assert.equal(laborFeeTotalAmount(calculation), 5);
});

test("labor-fee total does not count custom stone without 锆石 in auxiliary info", () => {
  const calculation = calculateQuoteCost("S925", {}, [
    { groupKey: "石头明细", auxiliaryInfo: "自定义明细", fieldValues: { unitPrice: "2.5", quantity: "2" } },
    { groupKey: "石头明细", auxiliaryInfo: "", fieldValues: { unitPrice: "3", quantity: "1", subtotal: "5" } },
  ]);
  assert.equal(calculation.breakdown.石头成本, 10);
  assert.equal(laborFeeTotalItems(calculation).find((item) => item.key === "石头成本")?.amount, 0);
  assert.equal(laborFeeTotalAmount(calculation), 0);
});

test("labor-fee total keeps stored zircon cost without falling back to other stones", () => {
  const calculation = calculateQuoteCost("S925", {}, [
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：锆石", fieldValues: { 石头成本: "3.2" } },
    { groupKey: "石头明细", auxiliaryInfo: "石头材质：其他", fieldValues: { 石头成本: "88" } },
  ]);
  assert.equal(calculation.breakdown.石头成本, 91.2);
  assert.equal(laborFeeTotalItems(calculation).find((item) => item.key === "石头成本")?.amount, 3.2);
  assert.equal(laborFeeTotalAmount(calculation), 3.2);
});
