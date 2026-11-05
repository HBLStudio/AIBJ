import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { AppConfig } from "../../shared/config.js";
import {
  calculateQuoteCost,
  calculateSemiFinishedWeight,
  formatCalculationNumber,
  isGoldMaterial,
  isSilverMaterial,
  normalizeStoredCalculation,
  parseStoredCalculation,
  validateQuoteCalculationInputs,
  type QuoteCalculationRow,
  supportsSemiFinishedWeight,
} from "../../shared/quote-calculation.js";
import { isKGoldPlainChainCatalogQuote } from "../../shared/k-gold-plain-chain.js";
import { resolveInitialPricingRows } from "./quote-reference.js";
import { getSessionUser } from "./feishu-auth.js";
import { getQuoteScope, quoteBelongsToScope, quoteCanWrite } from "./quote-access.js";
import { parseQuotePayload } from "./quote-payload.js";
import { getQuoteByIdOrFeishu } from "./quote-store.js";
import { canEditQuotePricing, canManageSilverPrice, getPricingPermissions, normalizeLinks, normalizedLinks, numericText, pricingInputSchema, quoteFollowsActiveSilverPrice, QUOTE_PRICING_VALIDATION_ERRORS, readSilverPriceIdempotencyKey, silverPriceSchema } from "./quote-pricing-policy.js";
import { quoteQuantityFromSources } from "../../shared/quote-quantity.js";
import { enqueueQuoteApprovedUpdatedNotification } from './quote-approved-updated-notifications.js'
import { insertQuoteSaveRecord } from './quote-save-records.js'
import { ensureCastingFeeRow, type QuoteDetailRow } from './quote-detail-rows.js'
import { normalizeStoredDetailRows } from './quote-detail-parsing.js'

export { getPricingPermissions, normalizeLinks, normalizedLinks, numericText, quoteFollowsActiveSilverPrice, readSilverPriceIdempotencyKey } from "./quote-pricing-policy.js";

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;
type QuoteRecord = { id: string; version: number | string; payload?: unknown; status?: string; owner_id?: string | null };


function quoteFields(quote: QuoteRecord) {
  const payload = parseQuotePayload(quote.payload);
  const { fields } = payload;
  return { payload, fields };
}

export function applyMaterialStylePreview(quote: QuoteRecord, previewMaterial?: string, previewStyle?: string) {
  const { payload, fields } = quoteFields(quote);
  if (!previewMaterial?.trim() && !previewStyle?.trim()) return quote;
  return {
    ...quote,
    payload: {
      ...payload,
      fields: {
        ...fields,
        ...(previewMaterial?.trim() ? { 材质: previewMaterial.trim().slice(0, 100) } : {}),
        ...(previewStyle?.trim() ? { 款式: previewStyle.trim().slice(0, 100) } : {}),
      },
    },
  };
}


function pricingResponse(pricing: Awaited<ReturnType<typeof resolveQuotePricing>>, permissions: ReturnType<typeof getPricingPermissions>) {
  return { ...pricing, ...permissions, links: permissions.showLinks ? pricing.links : [] };
}

export async function getActiveSilverPrice(pool: Queryable) {
  const result = await pool.query<{ id: string; price: string; effective_at: string; ended_at: string | null }>(
    `SELECT id, price::text, effective_at::text, ended_at::text
     FROM silver_price_periods
     WHERE ended_at IS NULL
     ORDER BY effective_at DESC
     LIMIT 1`,
  );
  return result.rows[0] ?? null;
}

export async function snapshotAutoSilverPriceIfNeeded(pool: Queryable, fields: Record<string, unknown>) {
  if (fields.银价来源 === "manual") return;
  if (!isSilverMaterial(String(fields.材质 ?? ""))) return;
  if (numericText(fields.银价)) return;
  const active = await getActiveSilverPrice(pool);
  if (active?.price) fields.银价 = active.price;
}

async function latestCalculationField(pool: Queryable, quoteId: string, field: "银价" | "足金金价") {
  const storedResult = await pool.query<{ inputs: unknown }>(
    "SELECT inputs FROM quote_calculations WHERE quote_id = $1 ORDER BY version DESC, created_at DESC LIMIT 1",
    [quoteId],
  );
  return numericText(parseStoredCalculation(storedResult.rows[0]?.inputs)?.inputs.fields[field]);
}

export async function snapshotGoldPriceIfNeeded(pool: Queryable, quoteId: string, fields: Record<string, unknown>) {
  if (!isGoldMaterial(String(fields.材质 ?? ""))) return;
  if (numericText(fields.足金金价)) return;
  const gold = await latestCalculationField(pool, quoteId, "足金金价");
  if (gold) fields.足金金价 = gold;
}

async function frozenAutoSilverPrice(pool: Queryable, quoteId: string, storedSilverPrice: string) {
  if (storedSilverPrice) return storedSilverPrice;
  return latestCalculationField(pool, quoteId, "银价");
}

async function frozenGoldPrice(pool: Queryable, quoteId: string, storedGoldPrice: string) {
  if (storedGoldPrice) return storedGoldPrice;
  return latestCalculationField(pool, quoteId, "足金金价");
}

async function getDetailRows(pool: Queryable, quoteId: string) {
  const result = await pool.query<{ rows: unknown; casting_fee_suppressed: boolean }>(
    "SELECT rows, casting_fee_suppressed FROM quote_detail_sets WHERE quote_id = $1",
    [quoteId],
  );
  const rows = normalizeStoredDetailRows(result.rows[0]?.rows);
  return {
    initialized: Boolean(result.rowCount),
    rows,
    castingFeeSuppressed: Boolean(result.rows[0]?.casting_fee_suppressed),
  };
}

export async function resolveQuotePricing(
  pool: Queryable,
  quote: QuoteRecord,
  rows?: QuoteCalculationRow[],
  useRecognitionFallback?: boolean,
) {
  const storedRows = rows === undefined ? await getDetailRows(pool, quote.id) : null;
  const { fields } = quoteFields(quote);
  const material = String(fields.材质 ?? "").trim();
  const style = String(fields.款式 ?? "").trim();
  const detailRows = rows ?? ensureCastingFeeRow(storedRows!.rows as QuoteDetailRow[], fields, material, style, storedRows!.castingFeeSuppressed);
  const showSemiFinishedWeight = supportsSemiFinishedWeight(material, style) && !isKGoldPlainChainCatalogQuote(fields);
  const showSilverPrice = isSilverMaterial(material);
  const showGoldPrice = isGoldMaterial(material);
  const activeSilverPrice = showSilverPrice ? await getActiveSilverPrice(pool) : null;
  const shouldUseRecognitionFallback = useRecognitionFallback ?? Boolean(storedRows && !storedRows.initialized);
  const storedResult = shouldUseRecognitionFallback
    ? await pool.query<{ inputs: unknown }>(
      "SELECT inputs FROM quote_calculations WHERE quote_id = $1 ORDER BY version DESC, created_at DESC LIMIT 1",
      [quote.id],
    ) : null;
  const previousCalculation = parseStoredCalculation(storedResult?.rows[0]?.inputs);
  const previousRows = normalizeStoredDetailRows(previousCalculation?.inputs.rows);
  const calculationRows = !isKGoldPlainChainCatalogQuote(fields) && shouldUseRecognitionFallback
    ? previousRows.length
      ? ensureCastingFeeRow(previousRows, fields, material, style)
      : await resolveInitialPricingRows(pool, String(fields.识别结果 ?? ""), material, String(fields.款式 ?? ""), fields)
    : detailRows;
  const silverPriceSource = fields.银价来源 === "manual" ? "manual" : "auto";
  const silverPriceFollowsActive = showSilverPrice && quoteFollowsActiveSilverPrice(quote.status, silverPriceSource);
  const semiFinishedWeight = showSemiFinishedWeight
    ? formatCalculationNumber(calculateSemiFinishedWeight(material, calculationRows, fields))
    : "";
  const storedSilverPrice = numericText(fields.银价);
  const silverPrice = !showSilverPrice
    ? ""
    : silverPriceFollowsActive
      ? activeSilverPrice?.price ?? storedSilverPrice
      : silverPriceSource === "manual"
        ? storedSilverPrice
        : await frozenAutoSilverPrice(pool, quote.id, storedSilverPrice);
  const goldPrice = showGoldPrice ? await frozenGoldPrice(pool, quote.id, numericText(fields.足金金价)) : "";
  const quoteQuantity = quoteQuantityFromSources({
    stored: fields.报价数量,
    recognition: fields.识别结果,
  });
  const links = normalizedLinks(fields.链接);
  const calculationFields = {
    ...fields,
    半成品重量: semiFinishedWeight,
    银价: silverPrice,
    足金金价: goldPrice,
  };
  let calculation = calculateQuoteCost(String(fields.材质 ?? ""), calculationFields, calculationRows);
  if (!calculationRows.length && shouldUseRecognitionFallback && previousCalculation) {
    calculation = normalizeStoredCalculation(material, previousCalculation, calculationFields);
  }
  return {
    semiFinishedWeight,
    silverPrice,
    silverPriceSource,
    silverPriceFollowsActive,
    goldPrice,
    showSemiFinishedWeight,
    showSilverPrice,
    showGoldPrice,
    quoteQuantity,
    links,
    activeSilverPrice,
    calculation,
  };
}

async function replaceActiveSilverPrice(client: PoolClient, userId: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('aibj.silver_price_periods', 0))");
  await client.query(
    `UPDATE silver_price_periods
     SET ended_at = clock_timestamp(), updated_by = $1
     WHERE ended_at IS NULL`,
    [userId],
  );
}

export async function registerQuotePricingRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { recordId: string }; Querystring: { previewMaterial?: string; previewStyle?: string } }>("/api/quotes/:recordId/pricing-inputs", async (request, reply) => {
    const session = await getSessionUser(request, config, pool);
    if (!session) return reply.code(401).send({ error: "unauthenticated" });
    if (!pool) return reply.code(503).send({ error: "database_not_configured" });
    const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId);
    const scope = await getQuoteScope(pool, session);
    if (!quote || !await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: "quote_not_found" });
    const pricing = await resolveQuotePricing(pool, applyMaterialStylePreview(quote, request.query.previewMaterial, request.query.previewStyle));
    return pricingResponse(pricing, getPricingPermissions(scope, await quoteCanWrite(pool, scope, quote)));
  });

  app.put<{ Params: { recordId: string }; Body: unknown }>("/api/quotes/:recordId/pricing-inputs", async (request, reply) => {
    const session = await getSessionUser(request, config, pool);
    if (!session) return reply.code(401).send({ error: "unauthenticated" });
    if (!pool) return reply.code(503).send({ error: "database_not_configured" });
    const parsed = pricingInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "quote_pricing_invalid" });
    if (!Object.keys(parsed.data).length) return reply.code(400).send({ error: "quote_pricing_required" });
    const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId);
    const scope = await getQuoteScope(pool, session);
    if (!quote || !await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: "quote_not_found" });
    const quoteWritable = await quoteCanWrite(pool, scope, quote);
    if (!canEditQuotePricing(scope) || !quoteWritable) return reply.code(403).send({ error: "quote_pricing_read_only" });
    const permissions = getPricingPermissions(scope, quoteWritable);
    if (parsed.data.links !== undefined && !permissions.canEditLinks) {
      return reply.code(403).send({ error: "quote_links_read_only" });
    }
    if (parsed.data.goldPrice !== undefined && !permissions.canEditGoldPrice) {
      return reply.code(403).send({ error: "gold_price_read_only" });
    }
    if ((parsed.data.silverPrice !== undefined || parsed.data.useActiveSilverPrice) && !permissions.canEditSilverPrice) {
      return reply.code(403).send({ error: "silver_price_read_only" });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query<{ payload: unknown; version: number; status: string }>(
        "SELECT payload, version, status FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
        [quote.id],
      );
      if (!locked.rowCount) throw new Error("quote_not_found");
      const current = { ...quote, status: locked.rows[0]!.status, payload: locked.rows[0]!.payload, version: locked.rows[0]!.version };
      const { payload, fields } = quoteFields(current);
      const before = {
        半成品重量: fields.半成品重量 ?? "",
        银价: fields.银价 ?? "",
        足金金价: fields.足金金价 ?? "",
        报价数量: fields.报价数量 ?? "",
        链接: fields.链接 ?? [],
      };
      const material = String(fields.材质 ?? "").trim();
      if (parsed.data.silverPrice !== undefined && !isSilverMaterial(material)) throw new Error("silver_price_not_supported");
      if (parsed.data.useActiveSilverPrice && !isSilverMaterial(material)) throw new Error("silver_price_not_supported");
      if (parsed.data.goldPrice !== undefined && !isGoldMaterial(material)) throw new Error("gold_price_not_supported");
      if (parsed.data.silverPrice !== undefined) {
        fields.银价 = parsed.data.silverPrice;
        fields.银价来源 = "manual";
      }
      if (parsed.data.useActiveSilverPrice) {
        fields.银价来源 = "auto";
        fields.银价 = "";
        if (quote.status === "approved") await snapshotAutoSilverPriceIfNeeded(client, fields);
      }
      if (parsed.data.goldPrice !== undefined) fields.足金金价 = parsed.data.goldPrice;
      if (parsed.data.quoteQuantity !== undefined) fields.报价数量 = parsed.data.quoteQuantity;
      if (parsed.data.links !== undefined) fields.链接 = normalizeLinks(parsed.data.links);
      const version = Number(current.version) + 1;
      fields.本地版本 = version;
      payload.fields = fields;
      const pricing = await resolveQuotePricing(client, { ...current, payload, status: quote.status });
      const validationError = validateQuoteCalculationInputs(String(fields.材质 ?? ""), pricing.calculation.inputs.fields, pricing.calculation.inputs.rows);
      if (validationError) throw new Error(validationError);
      if (quote.status === "approved" && fields.银价来源 !== "manual" && !numericText(fields.银价) && pricing.silverPrice) {
        fields.银价 = pricing.silverPrice;
        payload.fields = fields;
      }
      await client.query(
        `UPDATE quotes SET payload = $2, version = $3, final_amount = $4, updated_at = now()
         WHERE id = $1`,
        [quote.id, payload, version, pricing.calculation.result.toFixed(2)],
      );
      await client.query(
        `INSERT INTO quote_calculations (quote_id, version, result_amount, inputs, rule_version)
         VALUES ($1, $2, $3, $4, $5)`,
        [quote.id, version, pricing.calculation.result.toFixed(2), pricing.calculation, pricing.calculation.ruleVersion],
      );
      await client.query("INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, $2, $3)", [quote.id, version, payload]);
      await insertQuoteSaveRecord(client, {
        quoteId: quote.id,
        actorId: session.userId,
        action: 'quote.pricing.save',
        version,
        beforeValue: before,
        afterValue: {
          半成品重量: fields.半成品重量 ?? "",
          银价: pricing.silverPrice,
          足金金价: fields.足金金价 ?? "",
          报价数量: fields.报价数量 ?? "",
          链接: fields.链接 ?? [],
        },
      });
      await enqueueQuoteApprovedUpdatedNotification(client, config, {
        quoteId: quote.id,
        status: locked.rows[0]!.status,
        version,
        feishuRecordId: quote.feishu_record_id,
        salespersonUnionId: quote.salesperson_union_id,
        operatorUnionId: session.unionId,
        operatorName: session.name,
      });
      await client.query("SELECT pg_notify($1, $2)", ["aibj_quote_updated", JSON.stringify({ recordId: quote.feishu_record_id ?? quote.id, localId: quote.id, action: "pricing_updated" })]);
      await client.query("COMMIT");
      return pricingResponse(pricing, getPricingPermissions(scope, true));
    } catch (error) {
      await client.query("ROLLBACK").catch((rollbackError) => request.log.error({ err: rollbackError, quoteId: quote.id }, "Quote pricing rollback failed"));
      const code = error instanceof Error ? error.message : "quote_pricing_save_failed";
      if (QUOTE_PRICING_VALIDATION_ERRORS.has(code)) return reply.code(code === "quote_not_found" ? 404 : 400).send({ error: code });
      request.log.error({ err: error, quoteId: quote.id }, "Quote pricing save failed");
      return reply.code(500).send({ error: "quote_pricing_save_failed", requestId: request.id });
    } finally {
      client.release();
    }
  });

  app.get("/api/silver-prices", async (request, reply) => {
    const session = await getSessionUser(request, config, pool);
    if (!session) return reply.code(401).send({ error: "unauthenticated" });
    if (!pool) return reply.code(503).send({ error: "database_not_configured" });
    const scope = await getQuoteScope(pool, session);
    if (!canManageSilverPrice(scope)) return reply.code(403).send({ error: "silver_price_forbidden" });
    const periods = await pool.query<{ id: string; price: string; effective_at: string; ended_at: string | null; created_by_name: string | null }>(
      `SELECT p.id, p.price::text, p.effective_at::text, p.ended_at::text, u.name AS created_by_name
       FROM silver_price_periods p
       LEFT JOIN users u ON u.id = p.created_by
       ORDER BY p.effective_at DESC`,
    );
    return { active: await getActiveSilverPrice(pool), periods: periods.rows };
  });

  app.post<{ Body: unknown }>("/api/silver-prices", async (request, reply) => {
    const session = await getSessionUser(request, config, pool);
    if (!session) return reply.code(401).send({ error: "unauthenticated" });
    if (!pool) return reply.code(503).send({ error: "database_not_configured" });
    const scope = await getQuoteScope(pool, session);
    const parsed = silverPriceSchema.safeParse(request.body ?? {});
    if (!session.userId || !canManageSilverPrice(scope)) return reply.code(403).send({ error: "silver_price_forbidden" });
    if (!parsed.success) return reply.code(400).send({ error: "silver_price_invalid" });
    let idempotencyKey: string | null;
    try {
      idempotencyKey = readSilverPriceIdempotencyKey(request.headers['idempotency-key']);
    } catch {
      return reply.code(400).send({ error: 'silver_price_idempotency_key_invalid' });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (idempotencyKey) {
        await client.query(
          `INSERT INTO silver_price_requests (idempotency_key, owner_union_id, price)
           VALUES ($1, $2, $3) ON CONFLICT (idempotency_key) DO NOTHING`,
          [idempotencyKey, session.unionId, parsed.data.price],
        );
        const requestResult = await client.query<{ owner_union_id: string; price: string; period_id: string | null }>(
          `SELECT owner_union_id, price, period_id FROM silver_price_requests WHERE idempotency_key = $1 FOR UPDATE`,
          [idempotencyKey],
        );
        const requestRow = requestResult.rows[0];
        if (!requestRow) throw new Error('silver_price_idempotency_in_progress');
        if (requestRow.owner_union_id !== session.unionId || requestRow.price !== parsed.data.price) throw new Error('silver_price_idempotency_key_reused');
        if (requestRow.period_id) {
          const existing = await client.query<{ id: string; price: string; effective_at: string; ended_at: string | null }>(
            `SELECT id, price::text, effective_at::text, ended_at::text FROM silver_price_periods WHERE id = $1`,
            [requestRow.period_id],
          );
          if (!existing.rowCount) throw new Error('silver_price_idempotency_in_progress');
          await client.query("COMMIT");
          return existing.rows[0];
        }
      }
      await replaceActiveSilverPrice(client, session.userId);
      const created = await client.query<{ id: string; price: string; effective_at: string; ended_at: string | null }>(
        `INSERT INTO silver_price_periods (price, effective_at, created_by, updated_by)
         VALUES ($1, clock_timestamp(), $2, $2)
         RETURNING id, price::text, effective_at::text, ended_at::text`,
        [parsed.data.price, session.userId],
      );
      if (idempotencyKey) await client.query('UPDATE silver_price_requests SET period_id = $2 WHERE idempotency_key = $1', [idempotencyKey, created.rows[0]!.id]);
      await client.query("COMMIT");
      return created.rows[0];
    } catch (error) {
      await client.query("ROLLBACK").catch((rollbackError) => request.log.error({ err: rollbackError }, "Silver price creation rollback failed"));
      request.log.error({ err: error }, "Silver price creation failed");
      const code = error instanceof Error ? error.message : "silver_price_save_failed";
      if (code === 'silver_price_idempotency_key_reused' || code === 'silver_price_idempotency_in_progress') return reply.code(409).send({ error: code });
      return reply.code(500).send({ error: "silver_price_save_failed", requestId: request.id });
    } finally {
      client.release();
    }
  });

}
