import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { calculateQuoteCost } from "../../shared/quote-calculation.js";
import { loadQuoteDetailRows, normalizeStoredDetailRows } from "./quote-details.js";
import { allowedRowsForQuote, ensureCastingFeeRow, type QuoteDetailRow } from "./quote-detail-rows.js";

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
  const rows = [row("链条明细"), row("配件明细"), row("石头明细"), row("倒模费")];
  assert.deepEqual(
    allowedRowsForQuote(rows, { payload: { fields: { 材质: [{ text: "不锈钢" }], 款式: "戒指" } } }).map((item) => item.groupKey),
    ["链条明细", "配件明细", "石头明细"],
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

test("repairs a missing casting-fee row from casting weight", () => {
  const rows = ensureCastingFeeRow([
    row("执抛费"),
  ], { 材质: "S925", 款式: "耳夹", 倒模重量: "1.5", 银价: "14.5" }, "S925", "耳夹");
  const casting = rows.find((item) => item.groupKey === "倒模费");
  assert.deepEqual(casting && { quantity: casting.quantity, subtotal: casting.subtotal, unitPrice: casting.unitPrice }, {
    quantity: "1.5",
    subtotal: "0.6",
    unitPrice: "0.4",
  });
});

test("preserves a saved manual casting-fee subtotal when quote weight is zero", () => {
  const existing = {
    ...row("倒模费"),
    auxiliaryInfo: "倒模重量 × 0.4",
    unitPrice: "0.4",
    quantity: "0",
    subtotal: "2.52",
  };
  const rows = ensureCastingFeeRow(
    [existing],
    { 材质: "S925", 款式: "耳钉", 倒模重量: "0" },
    "S925",
    "耳钉",
  );

  assert.deepEqual(rows, [existing]);
  assert.equal(calculateQuoteCost("S925", { 款式: "耳钉" }, rows).breakdown.倒模费, 2.52);
});

test("updates casting quantity while retaining a manually edited subtotal", () => {
  const rows = ensureCastingFeeRow([
    {
      ...row("倒模费"),
      auxiliaryInfo: "倒模重量 × 0.4",
      unitPrice: "0.4",
      quantity: "0",
      subtotal: "2.52",
    },
  ], { 材质: "S925", 款式: "耳钉", 倒模重量: "6.3" }, "S925", "耳钉");

  assert.deepEqual(
    rows.find((item) => item.groupKey === "倒模费") && {
      quantity: rows.find((item) => item.groupKey === "倒模费")!.quantity,
      subtotal: rows.find((item) => item.groupKey === "倒模费")!.subtotal,
    },
    { quantity: "6.3", subtotal: "2.52" },
  );
});

test("recalculates an automatic casting-fee subtotal when weight changes", () => {
  const rows = ensureCastingFeeRow([
    {
      ...row("倒模费"),
      unitPrice: "0.4",
      quantity: "2",
      subtotal: "0.8",
    },
  ], { 材质: "S925", 款式: "耳钉", 倒模重量: "1.5" }, "S925", "耳钉");

  assert.deepEqual(
    rows.find((item) => item.groupKey === "倒模费") && {
      quantity: rows.find((item) => item.groupKey === "倒模费")!.quantity,
      subtotal: rows.find((item) => item.groupKey === "倒模费")!.subtotal,
    },
    { quantity: "1.5", subtotal: "0.6" },
  );
});

test("keeps an explicitly suppressed casting-fee row deleted", () => {
  const rows = ensureCastingFeeRow([
    row("倒模费"),
  ], { 材质: "S925", 款式: "耳夹", 倒模重量: "1.5" }, "S925", "耳夹", true);
  assert.equal(rows.some((item) => item.groupKey === "倒模费"), false);
});

test("opening an initialized detail set persists a repaired casting-fee row and pricing snapshot", async () => {
  const calls: string[] = [];
  const storedRows = [row("执抛费")];
  const client = {
    query: async <T>(sql: string) => {
      calls.push(sql);
      if (sql.includes("SELECT payload, version, status, owner_id FROM quotes")) {
        return { rows: [{ payload: { fields: { 材质: "S925", 款式: "耳夹", 倒模重量: "1.5", 银价: "14.5" } }, version: 8, status: "draft" }] as T[], rowCount: 1 };
      }
      if (sql.includes("FROM role_assignments")) return { rows: [{ code: "quoter" }] as T[], rowCount: 1 };
      if (sql.includes("FROM quote_quoter_access")) return { rows: [{}] as T[], rowCount: 1 };
      if (sql.includes("SELECT rows, version, casting_fee_suppressed FROM quote_detail_sets")) {
        return { rows: [{ rows: storedRows, version: 8, casting_fee_suppressed: false }] as T[], rowCount: 1 };
      }
      if (sql.includes("SELECT feishu_record_id FROM quotes")) return { rows: [{ feishu_record_id: "rec-test" }] as T[], rowCount: 1 };
      if (sql.includes("FROM silver_price_periods")) return { rows: [] as T[], rowCount: 0 };
      return { rows: [] as T[], rowCount: 1 };
    },
    release: () => undefined,
  };
  const pool = {
    query: async <T>(sql: string) => {
      calls.push(sql);
      if (sql.includes("SELECT rows, version, casting_fee_suppressed FROM quote_detail_sets")) {
        return { rows: [{ rows: storedRows, version: 8, casting_fee_suppressed: false }] as T[], rowCount: 1 };
      }
      if (sql.includes("FROM silver_price_periods")) return { rows: [] as T[], rowCount: 0 };
      return { rows: [] as T[], rowCount: 0 };
    },
    connect: async () => client,
  } as never;
  const loaded = await loadQuoteDetailRows(pool, {
    id: "quote-id",
    version: 8,
    status: "draft",
    payload: { fields: { 材质: "S925", 款式: "耳夹", 倒模重量: "1.5", 银价: "14.5" } },
  }, { autoRepairCastingFee: true, session: { userId: "user-id", unionId: "on-user" } });
  assert.equal(loaded.castingFeeRepaired, true);
  assert.equal(loaded.rows.find((item) => item.groupKey === "倒模费")?.subtotal, "0.6");
  assert.equal(calls.some((sql) => sql.includes("INSERT INTO quote_detail_sets")), true);
  assert.equal(calls.some((sql) => sql.includes("INSERT INTO quote_calculations")), true);
  assert.equal(calls.some((sql) => sql.includes("INSERT INTO quote_snapshots")), true);
  assert.equal(calls.includes("COMMIT"), true);
});

test("opening an already repaired detail set is idempotent", async () => {
  const casting = ensureCastingFeeRow([], { 材质: "S925", 款式: "耳夹", 倒模重量: "1.5" }, "S925", "耳夹")[0]!;
  let connected = false;
  const pool = {
    query: async <T>(sql: string) => sql.includes("quote_detail_sets")
      ? { rows: [{ rows: [casting], version: 9, casting_fee_suppressed: false }] as T[], rowCount: 1 }
      : { rows: [] as T[], rowCount: 0 },
    connect: async () => { connected = true; throw new Error("should_not_repair_again"); },
  } as never;
  const loaded = await loadQuoteDetailRows(pool, {
    id: "quote-id",
    version: 9,
    payload: { fields: { 材质: "S925", 款式: "耳夹", 倒模重量: "1.5", 银价: "14.5" } },
  }, { autoRepairCastingFee: true });
  assert.equal(loaded.castingFeeRepaired, false);
  assert.equal(connected, false);
});

test("opening an approved quote does not persist an automatic fee repair", async () => {
  let connected = false;
  const pool = {
    query: async <T>(sql: string) => sql.includes("quote_detail_sets")
      ? { rows: [{ rows: [row("执抛费")], version: 8, casting_fee_suppressed: false }] as T[], rowCount: 1 }
      : { rows: [] as T[], rowCount: 0 },
    connect: async () => { connected = true; throw new Error("should_not_recalculate_approved_quote"); },
  } as never;
  await loadQuoteDetailRows(pool, {
    id: "quote-id", version: 8, status: "approved",
    payload: { fields: { 材质: "S925", 款式: "耳夹", 倒模重量: "23.5" } },
  }, { autoRepairCastingFee: true });
  assert.equal(connected, false);
});

test("reloading a manual casting-fee subtotal without product weight keeps it in pricing", async () => {
  const savedCastingFee = {
    ...row("倒模费"),
    auxiliaryInfo: "倒模重量 × 0.4",
    unitPrice: "0.4",
    quantity: "0",
    subtotal: "2.52",
  };
  let connected = false;
  const pool = {
    query: async <T>(sql: string) => sql.includes("quote_detail_sets")
      ? { rows: [{ rows: [savedCastingFee], version: 7, casting_fee_suppressed: false }] as T[], rowCount: 1 }
      : { rows: [] as T[], rowCount: 0 },
    connect: async () => { connected = true; throw new Error("should_not_repair_existing_row"); },
  } as never;

  const loaded = await loadQuoteDetailRows(pool, {
    id: "quote-id",
    version: 7,
    status: "draft",
    payload: { fields: { 材质: "S925", 款式: "耳钉", 倒模重量: "0", 银价: "14.5", 银价来源: "manual" } },
  }, { autoRepairCastingFee: true });

  assert.equal(loaded.rows.find((item) => item.groupKey === "倒模费")?.subtotal, "2.52");
  assert.equal(loaded.calculation?.breakdown.倒模费, 2.52);
  assert.equal(connected, false);
});

test("automatic casting-fee repair rolls back when persistence fails", async () => {
  const calls: string[] = [];
  const client = {
    query: async <T>(sql: string) => {
      calls.push(sql);
      if (sql.includes("SELECT payload, version, status, owner_id FROM quotes")) return { rows: [{ payload: { fields: { 材质: "S925", 款式: "耳夹", 倒模重量: "1.5", 银价: "14.5" } }, version: 8, status: "draft" }] as T[], rowCount: 1 };
      if (sql.includes("FROM role_assignments")) return { rows: [{ code: "quoter" }] as T[], rowCount: 1 };
      if (sql.includes("FROM quote_quoter_access")) return { rows: [{}] as T[], rowCount: 1 };
      if (sql.includes("SELECT rows, version, casting_fee_suppressed FROM quote_detail_sets")) return { rows: [{ rows: [row("执抛费")], version: 8, casting_fee_suppressed: false }] as T[], rowCount: 1 };
      if (sql.includes("INSERT INTO quote_detail_sets")) throw new Error("write_failed");
      if (sql.includes("FROM silver_price_periods")) return { rows: [] as T[], rowCount: 0 };
      return { rows: [] as T[], rowCount: 1 };
    },
    release: () => undefined,
  };
  const pool = {
    query: async <T>(sql: string) => sql.includes("quote_detail_sets")
      ? { rows: [{ rows: [row("执抛费")], version: 8, casting_fee_suppressed: false }] as T[], rowCount: 1 }
      : { rows: [] as T[], rowCount: 0 },
    connect: async () => client,
  } as never;
  await assert.rejects(
    loadQuoteDetailRows(pool, { id: "quote-id", version: 8, payload: { fields: { 材质: "S925", 款式: "耳夹", 倒模重量: "1.5", 银价: "14.5" } } },
      { autoRepairCastingFee: true, session: { userId: "user-id", unionId: "on-user" } }),
    /write_failed/,
  );
  assert.equal(calls.includes("ROLLBACK"), true);
});
