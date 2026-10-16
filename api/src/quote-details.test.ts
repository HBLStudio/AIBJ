import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { normalizeStoredDetailRows } from "./quote-details.js";
import { allowedRowsForQuote, type QuoteDetailRow } from "./quote-detail-rows.js";

const row = (groupKey: string): QuoteDetailRow => ({
  id: groupKey,
  groupKey,
  sourceType: "custom",
  auxiliaryInfo: "",
  unitPrice: "",
  quantity: "",
  subtotal: "",
  note: "",
});

test("filters detail rows using normalized quote fields", () => {
  const rows = [row("链条明细"), row("石头明细"), row("倒模费")];
  assert.deepEqual(
    allowedRowsForQuote(rows, { payload: { fields: { 材质: [{ text: "不锈钢" }], 款式: "戒指" } } }).map((item) => item.groupKey),
    ["石头明细"],
  );
});

test("drops reference rows whose snapshot 款式 no longer matches the quote", () => {
  const rows: QuoteDetailRow[] = [
    {
      ...row("倒模电镀费"),
      id: "DMDDF-0004",
      sourceType: "reference",
      referenceBusinessId: "DMDDF-0004",
      referenceCategory: "倒模电镀费表",
      referenceSnapshot: { sourceVersion: 1, fields: { 款式: "吊坠" } },
    },
    row("石头明细"),
  ];
  assert.deepEqual(
    allowedRowsForQuote(rows, { payload: { fields: { 材质: "S925", 款式: "吊坠" } } }).map((item) => item.id),
    ["DMDDF-0004", "石头明细"],
  );
  assert.deepEqual(
    allowedRowsForQuote(rows, { payload: { fields: { 材质: "S925", 款式: "套链（链条+吊坠）" } } }).map((item) => item.id),
    ["石头明细"],
  );
});

test("normalizes stored detail rows and drops malformed entries", () => {
  const rows = normalizeStoredDetailRows([
    { id: "row-1", groupKey: "链条明细", sourceType: "custom", quantity: 2, fieldValues: { length: 3 } },
    { id: "bad-group", groupKey: "not-editable", sourceType: "custom" },
    { id: "bad-reference", groupKey: "链条明细", sourceType: "reference" },
    "invalid",
  ]);
  assert.deepEqual(rows, [{
    id: "row-1", groupKey: "链条明细", sourceType: "custom", quantity: "2", fieldValues: { length: "3" },
    auxiliaryInfo: "", unitPrice: "", subtotal: "", note: "",
  }]);
});

test("recovers calculation-only stored rows that lost sourceType", () => {
  const rows = normalizeStoredDetailRows([
    { groupKey: "镶工费", unitPrice: "0.2", quantity: "1", subtotal: "20", auxiliaryInfo: "锆石", referenceSnapshot: { fields: { 石头材质: "锆石" } } },
    { groupKey: "石头明细", referenceBusinessId: "ST-001", unitPrice: "1" },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.sourceType, "custom");
  assert.equal(rows[0]?.groupKey, "镶工费");
  assert.equal(rows[0]?.subtotal, "20");
  assert.deepEqual(rows[0]?.referenceSnapshot, { sourceVersion: 1, fields: { 石头材质: "锆石" } });
  assert.equal(rows[1]?.sourceType, "reference");
  assert.equal(rows[1]?.referenceBusinessId, "ST-001");
  assert.ok(rows[0]?.id);
});

test("keeps catalog 基础工费 and 补口费 rows for 素链 quotes", () => {
  const rows = normalizeStoredDetailRows([
    { id: "labor", groupKey: "基础工费", sourceType: "custom", subtotal: "30" },
    { id: "patch", groupKey: "补口费", sourceType: "custom", subtotal: "2.5" },
  ]);
  assert.deepEqual(rows.map((item) => item.groupKey), ["基础工费", "补口费"]);
  assert.deepEqual(
    allowedRowsForQuote(rows, { payload: { fields: { 材质: "14K", 款式: "素链-项链" } } }).map((item) => item.groupKey),
    ["基础工费", "补口费"],
  );
});

test("keeps valid reference snapshots while normalizing stored values", () => {
  const [row] = normalizeStoredDetailRows([{
    id: "row-2", groupKey: "石头明细", sourceType: "reference", referenceBusinessId: "ref-1",
    referenceSnapshot: { sourceVersion: "4", fields: { 规格: "2mm" } },
  }]);
  assert.deepEqual(row?.referenceSnapshot, { sourceVersion: 4, fields: { 规格: "2mm" } });
});

test("binds quote detail rows as jsonb JSON text instead of a PostgreSQL array", () => {
  const source = fs.readFileSync(new URL("./quote-details.ts", import.meta.url), "utf8");
  assert.match(source, /jsonbParam\(rows\)/);
  assert.doesNotMatch(source, /\[quote\.id, detailVersion, rows, session\.userId\]/);
});

test("drops oversized or deeply nested stored reference snapshots", () => {
  let deeplyNested: unknown = "value";
  for (let index = 0; index < 10; index += 1) deeplyNested = [deeplyNested];
  const oversizedFields = Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`field-${index}`, "value"]));
  const rows = normalizeStoredDetailRows([
    { id: "deep", groupKey: "石头明细", sourceType: "reference", referenceBusinessId: "ref-deep", referenceSnapshot: { sourceVersion: 1, fields: { value: deeplyNested } } },
    { id: "wide", groupKey: "石头明细", sourceType: "reference", referenceBusinessId: "ref-wide", referenceSnapshot: { sourceVersion: 1, fields: oversizedFields } },
  ]);
  assert.equal(rows[0]?.referenceSnapshot, undefined);
  assert.equal(rows[1]?.referenceSnapshot, undefined);
});
