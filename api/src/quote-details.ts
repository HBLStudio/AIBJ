import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { AppConfig } from "../../shared/config.js";
import { jsonbParam } from "../../shared/json.js";
import { calculateSemiFinishedWeight, formatCalculationNumber, supportsSemiFinishedWeight, validateQuoteCalculationInputs, type QuoteCalculation } from "../../shared/quote-calculation.js";
import { REFERENCE_COMPONENTS, STONE_TABLE } from "../../shared/reference-config.js";
import { getSessionUser } from "./feishu-auth.js";
import { getQuoteScope, quoteBelongsToScope, quoteCanWrite } from "./quote-access.js";
import { enqueueQuoteApprovedUpdatedNotification } from './quote-approved-updated-notifications.js';
import { applyReferenceImagesToDetailRows } from "./quote-detail-images.js";
import { normalizeStoredDetailRows, parseRows } from './quote-detail-parsing.js';
import { DETAIL_SAVE_VALIDATION_ERRORS, GROUP_ALIASES, SALES_SYNC_GROUPS, allowedRowsForQuote, type QuoteDetailRow } from "./quote-detail-rows.js";
import { parseQuotePayload } from "./quote-payload.js";
import { resolveQuotePricing } from "./quote-pricing.js";
import { insertQuoteSaveRecord } from './quote-save-records.js';
import { getQuoteByIdOrFeishu } from "./quote-store.js";
import { normalizeReferenceSnapshotFields, referenceFieldsFromPayload } from "./reference-snapshot.js";
import { loadStoneShapeCatalogMap } from "./stone-shape-catalog.js";
export { normalizeStoredDetailRows, parseRows } from './quote-detail-parsing.js';

export type { QuoteDetailRow } from "./quote-detail-rows.js";

export async function snapshotReferences(
  pool: Pool,
  rows: Array<Omit<QuoteDetailRow, "referenceSnapshot">>,
) {
  const referenceRows = rows.filter(
    (row) => row.sourceType === "reference" && row.referenceBusinessId,
  );
  if (!referenceRows.length) return rows.map((row) => ({ ...row }));
  const byCategory = new Map<string, string[]>();
  for (const row of referenceRows) {
    const category = REFERENCE_COMPONENTS[row.groupKey]?.category;
    if (!category) throw new Error("detail_reference_category_invalid");
    const ids = byCategory.get(category) ?? [];
    ids.push(row.referenceBusinessId!);
    byCategory.set(category, ids);
  }
  const snapshots = new Map<
    string,
    { sourceVersion: number; fields: Record<string, unknown> }
  >();
  for (const [category, ids] of byCategory) {
    const result = await pool.query<{
      feishu_record_id: string;
      business_id: string;
      source_version: number;
      payload: unknown;
    }>(
      `SELECT feishu_record_id, business_id, source_version, payload
       FROM reference_records
       WHERE category = $1 AND (feishu_record_id = ANY($2::text[]) OR business_id = ANY($2::text[])) AND deleted_at IS NULL`,
      [category, ids],
    );
    for (const record of result.rows) {
      const fields = normalizeReferenceSnapshotFields(referenceFieldsFromPayload(record.payload));
      if (!fields) throw new Error("detail_reference_snapshot_invalid");
      snapshots.set(`${category}:${record.feishu_record_id}`, {
        sourceVersion: Number(record.source_version) || 1,
        fields,
      });
      if (record.business_id)
        snapshots.set(`${category}:${record.business_id}`, {
          sourceVersion: Number(record.source_version) || 1,
          fields,
        });
    }
  }
  return rows.map((row) => {
    if (row.sourceType !== "reference") return { ...row };
    const category = REFERENCE_COMPONENTS[row.groupKey]!.category;
    const snapshot = snapshots.get(`${category}:${row.referenceBusinessId}`);
    return snapshot
      ? { ...row, referenceCategory: category, referenceSnapshot: snapshot }
      : { ...row, referenceCategory: category };
  });
}

export async function hydrateStoredRows(
  pool: Pool,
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

export async function loadQuoteDetailRows(
  pool: Pool,
  quote: { id: string; version: number | string; payload?: unknown; description?: string; status?: string; owner_id?: string | null },
) {
  const result = await pool.query<{ rows: unknown }>(
    "SELECT rows FROM quote_detail_sets WHERE quote_id = $1",
    [quote.id],
  );
  const hydratedRows = await hydrateStoredRows(pool, result.rows[0]?.rows ?? []);
  const allowedRows = allowedRowsForQuote(hydratedRows, quote);
  const calculation: QuoteCalculation = (await resolveQuotePricing(pool, quote, allowedRows, !result.rowCount)).calculation;
  return {
    initialized: Boolean(result.rowCount),
    rows: hydratedRows,
    calculation,
  };
}

export async function registerQuoteDetailRoutes(
  app: FastifyInstance,
  config: AppConfig,
  pool: Pool | null,
) {
  app.get<{ Params: { recordId: string } }>(
    "/api/quotes/:recordId/detail-rows",
    async (request, reply) => {
      const session = await getSessionUser(request, config, pool);
      if (!session) return reply.code(401).send({ error: "unauthenticated" });
      if (!pool)
        return reply.code(503).send({ error: "database_not_configured" });
      const scope = await getQuoteScope(pool, session);
      const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId);
      if (!quote) return reply.code(404).send({ error: "quote_not_found" });
      if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: "quote_not_found" });
      return loadQuoteDetailRows(pool, quote);
    },
  );

  app.put<{ Params: { recordId: string }; Body: { rows?: unknown } }>(
    "/api/quotes/:recordId/detail-rows",
    async (request, reply) => {
      const session = await getSessionUser(request, config, pool);
      if (!session) return reply.code(401).send({ error: "unauthenticated" });
      if (!pool)
        return reply.code(503).send({ error: "database_not_configured" });
      const scope = await getQuoteScope(pool, session);
      const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId);
      if (!quote) return reply.code(404).send({ error: "quote_not_found" });
      if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: "quote_not_found" });
      if (!await quoteCanWrite(pool, scope, quote)) return reply.code(403).send({ error: "quote_read_only" });
      try {
        let rows = allowedRowsForQuote(await snapshotReferences(
          pool,
          parseRows(request.body?.rows),
        ), quote);
        const client = await pool.connect();
        const saveRecordId = randomUUID();
        try {
          await client.query('BEGIN');
          const previous = await client.query<{ version: number; rows: unknown }>(
            'SELECT version, rows FROM quote_detail_sets WHERE quote_id = $1 FOR UPDATE',
            [quote.id],
          );
          if (scope.hasSalesRole && !scope.hasQuoterRole && !scope.isSuperAdmin) {
            const previousRows = normalizeStoredDetailRows(previous.rows[0]?.rows);
            const visibleIds = new Set(rows.map((row) => row.id));
            rows = [
              ...previousRows.filter((row) => !SALES_SYNC_GROUPS.has(GROUP_ALIASES[row.groupKey] ?? row.groupKey) && !visibleIds.has(row.id)),
              ...rows,
            ];
          }
          const detailVersion = Number(previous.rows[0]?.version ?? 0) + 1;
          const lockedQuote = await client.query<{ payload: unknown; version: number; status: string }>(
            'SELECT payload, version, status FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
            [quote.id],
          );
          if (!lockedQuote.rowCount) throw new Error('quote_not_found');
          const payload = parseQuotePayload(lockedQuote.rows[0]!.payload);
          const fields = { ...payload.fields };
          const previousWeight = fields.半成品重量 ?? '';
          const material = String(fields.材质 ?? '');
          const style = String(fields.款式 ?? '');
          fields.半成品重量 = supportsSemiFinishedWeight(material, style)
            ? formatCalculationNumber(calculateSemiFinishedWeight(material, rows, fields))
            : '';
          const version = Number(lockedQuote.rows[0]!.version) + 1;
          fields.本地版本 = version;
          payload.fields = fields;
          const calculation = (await resolveQuotePricing(client, { ...quote, payload, version }, rows)).calculation;
          const validationError = validateQuoteCalculationInputs(material, calculation.inputs.fields, calculation.inputs.rows);
          if (validationError) throw new Error(validationError);
          await client.query(
            `INSERT INTO quote_detail_sets (quote_id, version, rows, updated_by)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (quote_id) DO UPDATE
             SET version = EXCLUDED.version, rows = EXCLUDED.rows, updated_by = EXCLUDED.updated_by, updated_at = now()`,
            [quote.id, detailVersion, jsonbParam(rows), session.userId],
          );
          await client.query(
            `UPDATE quotes SET payload = $2, version = $3, final_amount = $4, updated_at = now()
             WHERE id = $1`,
            [quote.id, payload, version, calculation.result.toFixed(2)],
          );
          await client.query(
            `INSERT INTO quote_calculations (quote_id, version, result_amount, inputs, rule_version)
             VALUES ($1, $2, $3, $4, $5)`,
            [quote.id, version, calculation.result.toFixed(2), calculation, calculation.ruleVersion],
          );
          await client.query('INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, $2, $3)', [quote.id, version, payload]);
          await insertQuoteSaveRecord(client, {
            quoteId: quote.id,
            actorId: session.userId,
            action: 'quote.detail.save',
            version,
            beforeValue: { rows: previous.rows[0]?.rows ?? [], 半成品重量: previousWeight },
            afterValue: { rows, 半成品重量: fields.半成品重量 },
            saveRecordId,
          });
          await enqueueQuoteApprovedUpdatedNotification(client, config, {
            quoteId: quote.id,
            status: lockedQuote.rows[0]!.status,
            version,
            feishuRecordId: quote.feishu_record_id,
            salespersonUnionId: quote.salesperson_union_id,
            operatorUnionId: session.unionId,
            operatorName: session.name,
          });
          await client.query('SELECT pg_notify($1, $2)', ['aibj_quote_updated', JSON.stringify({ recordId: quote.feishu_record_id ?? quote.id, localId: quote.id, action: 'detail_updated' })]);
          await client.query('COMMIT');
          return { version, saveRecordId, rows, calculation };
      } catch (error) {
          await client.query('ROLLBACK').catch((rollbackError) => request.log.error({ err: rollbackError, quoteId: quote.id }, 'Quote detail rollback failed'));
          throw error;
        } finally {
          client.release();
        }
      } catch (error) {
        const code = error instanceof Error ? error.message : "";
        if (code === "quote_not_found") return reply.code(404).send({ error: code });
        if (DETAIL_SAVE_VALIDATION_ERRORS.has(code) || code === "quote_gold_price_required" || code === "quote_stone_weight_required") return reply.code(400).send({ error: code });
        request.log.error({ err: error, quoteId: quote.id }, "Quote detail save failed");
        return reply.code(500).send({ error: "quote_detail_save_failed", requestId: request.id });
      }
    },
  );
}
