import assert from "node:assert/strict";
import test from "node:test";
import { detailRowMatchesMaterialStyle, matchingDetailRows } from "./detail-row-match.js";

test("invalidates 倒模电镀费 reference rows when snapshot 款式 no longer matches", () => {
  const row = {
    groupKey: "倒模电镀费",
    referenceCategory: "倒模电镀费表",
    referenceSnapshot: { fields: { 款式: "吊坠", 规格: "尺寸5-9mm0.5-0.8g" } },
  };
  assert.equal(detailRowMatchesMaterialStyle(row, "S925", "吊坠"), true);
  assert.equal(detailRowMatchesMaterialStyle(row, "S925", "套链（链条+吊坠）"), false);
  assert.equal(detailRowMatchesMaterialStyle({ ...row, referenceSnapshot: { fields: { 款式: [{ text: "吊坠" }] } } }, "S925", "吊坠"), true);
});

test("invalidates 版费 and 利润 reference rows when snapshot 款式 no longer matches", () => {
  const plate = {
    groupKey: "版费",
    referenceCategory: "版费表",
    referenceSnapshot: { fields: { 款式: "吊坠", 规格: "尺寸5-9mm0.5-0.8g" } },
  };
  const profit = {
    groupKey: "利润",
    referenceCategory: "利润表",
    referenceSnapshot: { fields: { 款式: "吊坠", 件数: "1" } },
  };
  assert.equal(detailRowMatchesMaterialStyle(plate, "S925", "吊坠"), true);
  assert.equal(detailRowMatchesMaterialStyle(plate, "S925", "套链（链条+吊坠）"), false);
  assert.equal(detailRowMatchesMaterialStyle(profit, "S925", "吊坠"), true);
  assert.equal(detailRowMatchesMaterialStyle(profit, "S925", "套链（链条+吊坠）"), false);
});

test("keeps custom rows that still belong to an allowed group after style change", () => {
  const row = { groupKey: "倒模电镀费", referenceSnapshot: { fields: {} } };
  assert.equal(detailRowMatchesMaterialStyle(row, "S925", "吊坠"), true);
  assert.equal(detailRowMatchesMaterialStyle(row, "S925", "套链（链条+吊坠）"), true);
  assert.equal(detailRowMatchesMaterialStyle(row, "S925", "素链-手链"), false);
});

test("keeps chain and accessory rows regardless of snapshot material or style", () => {
  const row = {
    groupKey: "链条明细",
    referenceCategory: "链条表",
    referenceSnapshot: { fields: { 款式: "耳圈", 金属材质: "S925" } },
  };
  assert.equal(detailRowMatchesMaterialStyle(row, "S925", "素链-手链"), true);
  assert.equal(detailRowMatchesMaterialStyle(row, "银", "素链-手链"), true);
  assert.equal(detailRowMatchesMaterialStyle(row, "18K", "戒指"), true);
  assert.equal(detailRowMatchesMaterialStyle({ ...row, groupKey: "配件明细", referenceCategory: "配件表" }, "不锈钢", "定制配件"), true);
});

test("keeps catalog 基础工费 and 补口费 custom rows", () => {
  const labor = { groupKey: "基础工费", sourceType: "custom" };
  const patch = { groupKey: "补口费", sourceType: "custom" };
  assert.equal(detailRowMatchesMaterialStyle(labor, "14K", "素链-项链"), true);
  assert.equal(detailRowMatchesMaterialStyle(patch, "14K", "素链-手链"), true);
  assert.deepEqual(
    matchingDetailRows([labor, patch, { groupKey: "石头明细" }], "14K", "素链-项链").map((row) => row.groupKey),
    ["基础工费", "补口费"],
  );
});

test("matchingDetailRows keeps unmatched rows out of the visible set without mutating source", () => {
  const pendant = {
    id: "DMDDF-0004",
    groupKey: "倒模电镀费",
    referenceSnapshot: { fields: { 款式: "吊坠" } },
  };
  const stone = { id: "stone-1", groupKey: "石头明细" };
  const rows = [pendant, stone];
  assert.deepEqual(matchingDetailRows(rows, "S925", "吊坠").map((row) => row.id), ["DMDDF-0004", "stone-1"]);
  assert.deepEqual(matchingDetailRows(rows, "S925", "套链（链条+吊坠）").map((row) => row.id), ["stone-1"]);
  assert.equal(rows.length, 2);
});
