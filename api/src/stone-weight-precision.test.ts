import assert from "node:assert/strict";
import test from "node:test";
import { REFERENCE_COMPONENTS } from "../../shared/reference-config.js";
import { referenceDisplayFields } from "./quote-reference-recognition.js";
import { resolveRecognitionReferenceTable } from "./quote-reference.js";
import { normalizeStoredDetailRows, parseRows } from "./quote-detail-parsing.js";
import { snapshotReferences } from "./quote-details.js";
import { quoteRowAmount } from "../../shared/quote-calculation.js";

test("detail save parsing and reference snapshots retain precise, zero and manual stone weights", async () => {
  const pool = {
    query: async () => ({ rows: [{
      feishu_record_id: "rec-small-stone", business_id: "ST-00629", source_version: 1,
      payload: { fields: { "石头重量(ct)": 0.003, 损耗: 1.32, 石头材质: ["莫桑"] } },
    }] }),
  } as never;
  for (const weight of ["0", "0.003", "0.003125"]) {
    const rows = [{
      id: "stone-small", groupKey: "石头明细", sourceType: "reference",
      referenceBusinessId: "ST-00629", referenceCategory: "石头表",
      auxiliaryInfo: "石头材质：莫桑", unitPrice: "13", quantity: "35", subtotal: "", note: "",
      fieldValues: { stoneWeight: weight, quantity: "35" },
      referenceSnapshot: { fields: { "石头重量(ct)": 0.003 } },
    }];
    const parsed = parseRows(JSON.parse(JSON.stringify(rows)));
    const snapshotted = await snapshotReferences(pool, parsed);
    const stored = normalizeStoredDetailRows(JSON.parse(JSON.stringify(snapshotted)))[0]!;
    assert.equal(stored.fieldValues?.stoneWeight, weight);
    assert.equal(stored.referenceSnapshot?.fields?.["石头重量(ct)"], 0.003);
    assert.ok(Math.abs(quoteRowAmount(stored, "S925") - 13 * Number(weight) * 35 * 1.32) < 1e-10);
  }
});

for (const label of ["石头重量(ct)", "石头重量", "重量"]) {
  test(`reference API preserves original small stone weights from ${label}`, async () => {
    for (const weight of [0, 0.003, 0.004, 0.005, 0.013, 0.003125]) {
      const fields = { 石头ID: "ST-00629", 石头材质: ["莫桑"], [label]: weight, "单价(CNY)": 13, 损耗: 1.32 };
      const original = structuredClone(fields);
      const displayed = referenceDisplayFields(fields, REFERENCE_COMPONENTS.石头明细!);
      assert.equal(displayed.find((field) => field.label === "石头重量(ct)")?.value, String(weight));
      const pool = {
        query: async (_sql: string, params?: unknown[]) => ({
          rows: params?.[0] === "石头材质形状表" ? [] : [{ business_id: "ST-00629", payload: { fields } }],
        }),
      } as never;
      const table = await resolveRecognitionReferenceTable(pool, JSON.stringify({ 石头明细: ["ST-00629,35pcs"] }), "石头明细");
      assert.equal(table?.records[0]?.fields.find((field) => field.label === "石头重量(ct)")?.value, String(weight));
      assert.deepEqual(fields, original);
    }
  });
}
