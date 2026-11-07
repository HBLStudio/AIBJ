import type { Pool, PoolClient } from "pg";
import { calculateCastingWeight, type QuoteCalculation } from "../../shared/quote-calculation.js";
import { hasCastingFee } from "../../shared/casting-rules.js";
import { REFERENCE_COMPONENTS, STONE_TABLE } from "../../shared/reference-config.js";
import { applyReferenceImagesToDetailRows } from "./quote-detail-images.js";
import { normalizeStoredDetailRows } from "./quote-detail-parsing.js";
import { allowedRowsForQuote, ensureCastingFeeRow, type QuoteDetailRow } from "./quote-detail-rows.js";
import { parseQuotePayload } from "./quote-payload.js";
import { resolveQuotePricing } from "./quote-pricing.js";
import { normalizeReferenceSnapshotFields, referenceFieldsFromPayload } from "./reference-snapshot.js";
import { loadStoneShapeCatalogMap } from "./stone-shape-catalog.js";

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;

export async function hydrateStoredRows(
  pool: Queryable,
  value: unknown,
): Promise<QuoteDetailRow[]> {
  const rows = normalizeStoredDetailRows(value);
  const lookups = new Map<string, string[]>();
  for (const row of rows) {
    if (
      row.sourceType !== "reference" ||
      typeof row.referenceBusinessId !== "string"
    )
      continue;
    const category =
      typeof row.referenceCategory === "string"
        ? row.referenceCategory
        : REFERENCE_COMPONENTS[String(row.groupKey)]?.category;
    if (!category) continue;
    const ids = lookups.get(category) ?? [];
    ids.push(row.referenceBusinessId);
    lookups.set(category, ids);
  }
  const snapshots = new Map<
    string,
    { sourceVersion: number; fields: Record<string, unknown> }
  >();
  const imageRecords = new Map<string, { businessId: string; payload: unknown }>();
  for (const [category, ids] of lookups) {
    const result = await pool.query<{
      feishu_record_id: string;
      business_id: string;
      source_version: number;
      payload: unknown;
    }>(
      `SELECT feishu_record_id, business_id, source_version, payload
       FROM reference_records
       WHERE category = $1 AND (feishu_record_id = ANY($2::text[]) OR business_id = ANY($2::text[])) AND deleted_at IS NULL`,
      [category, [...new Set(ids)]],
    );
    for (const record of result.rows) {
      const imageRecord = { businessId: record.business_id, payload: record.payload };
      imageRecords.set(`${category}:${record.feishu_record_id}`, imageRecord);
      if (record.business_id) imageRecords.set(`${category}:${record.business_id}`, imageRecord);
      const fields = normalizeReferenceSnapshotFields(referenceFieldsFromPayload(record.payload));
      if (!fields) continue;
      const snapshot = {
        sourceVersion: Number(record.source_version) || 1,
        fields,
      };
      snapshots.set(`${category}:${record.feishu_record_id}`, snapshot);
      if (record.business_id)
        snapshots.set(`${category}:${record.business_id}`, snapshot);
    }
  }
  const catalogs = lookups.has(STONE_TABLE) ? await loadStoneShapeCatalogMap(pool) : new Map();
  return applyReferenceImagesToDetailRows(rows.map((row) => {
    if (row.sourceType !== "reference") return row;
    const category =
      typeof row.referenceCategory === "string"
        ? row.referenceCategory
        : REFERENCE_COMPONENTS[String(row.groupKey)]?.category;
    const snapshot = category
      ? snapshots.get(`${category}:${String(row.referenceBusinessId)}`)
      : undefined;
    return snapshot
      ? { ...row, referenceCategory: category, referenceSnapshot: snapshot }
      : row;
  }), imageRecords, catalogs);
}

export async function calculateLoadedDetail(
  pool: Queryable,
  quote: { id: string; version: number | string; payload?: unknown; description?: string; status?: string; owner_id?: string | null },
  storedRows: unknown,
  initialized: boolean,
  suppressed: boolean,
) {
  const hydratedRows = await hydrateStoredRows(pool, storedRows);
  const payload = parseQuotePayload(quote.payload);
  const fields = payload.fields;
  const material = String(fields.材质 ?? "");
  const style = String(fields.款式 ?? "");
  const repairedRows = ensureCastingFeeRow(
    hydratedRows, fields, material, style, suppressed,
    !(initialized && quote.status === "approved"),
  );
  const storedCastingFee = hydratedRows.find((row) => row.groupKey === "倒模费");
  const repairedCastingFee = repairedRows.find((row) => row.groupKey === "倒模费");
  const castingFeeRepaired = Boolean(initialized && repairedCastingFee && !suppressed && hasCastingFee(material, style) && calculateCastingWeight(fields) > 0 && (
    !storedCastingFee
    || storedCastingFee.unitPrice !== repairedCastingFee?.unitPrice
    || storedCastingFee.quantity !== repairedCastingFee?.quantity
    || storedCastingFee.subtotal !== repairedCastingFee?.subtotal
    || storedCastingFee.auxiliaryInfo !== repairedCastingFee?.auxiliaryInfo
  ));
  const calculationRows = allowedRowsForQuote(repairedRows, quote);
  const pricing = await resolveQuotePricing(pool, quote, calculationRows, !initialized);
  // The priced recognition rows must also be the editable/saveable rows. Returning
  // only the casting fee switches the browser to an incomplete set on first edit.
  const initialRows = initialized ? repairedRows : await hydrateStoredRows(pool, pricing.calculation.inputs.rows);
  const rows = initialized || quote.status === "approved" ? initialRows
    : ensureCastingFeeRow(initialRows, fields, material, style, suppressed);
  const calculation: QuoteCalculation = initialized || !rows.length
    ? pricing.calculation
    : (await resolveQuotePricing(pool, quote, allowedRowsForQuote(rows, quote), false)).calculation;
  return { initialized, rows, castingFeeSuppressed: suppressed, castingFeeRepaired, calculation };
}
