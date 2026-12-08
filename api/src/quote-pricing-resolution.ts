import type { Pool, PoolClient } from "pg";
import {
  calculateQuoteCost, calculateSemiFinishedWeight, formatCalculationNumber,
  isGoldMaterial, isSilverMaterial, normalizeStoredCalculation, parseStoredCalculation,
  supportsSemiFinishedWeight, type QuoteCalculationRow,
} from "../../shared/quote-calculation.js";
import { isKGoldPlainChainCatalogQuote } from "../../shared/k-gold-plain-chain.js";
import { quoteQuantityFromSources } from "../../shared/quote-quantity.js";
import { parseQuotePayload } from "./quote-payload.js";
import { resolveInitialPricingRows } from "./quote-reference.js";
import { normalizedLinks, numericText, quoteFollowsActiveSilverPrice } from "./quote-pricing-policy.js";
import { ensureCastingFeeRow, type QuoteDetailRow } from "./quote-detail-rows.js";
import { normalizeStoredDetailRows } from "./quote-detail-parsing.js";

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;
type QuoteRecord = { id: string; version: number | string; payload?: unknown; status?: string; owner_id?: string | null };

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

export async function freezeAutoSilverPriceAtApproval(pool: Queryable, quoteId: string, fields: Record<string, unknown>) {
  if (fields.银价来源 === "manual") return null;
  if (!isSilverMaterial(String(fields.材质 ?? ""))) return null;
  const active = await getActiveSilverPrice(pool);
  if (!active?.price) return null;
  const lastCalculationPrice = await latestCalculationField(pool, quoteId, "银价");
  fields.银价 = active.price;
  return { price: active.price, amountChanged: lastCalculationPrice !== active.price };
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
  const { fields } = parseQuotePayload(quote.payload);
  const material = String(fields.材质 ?? "").trim();
  const style = String(fields.款式 ?? "").trim();
  // An approved detail set is a saved business decision, including an absent fee.
  const detailRows = rows ?? ensureCastingFeeRow(
    storedRows!.rows as QuoteDetailRow[], fields, material, style, storedRows!.castingFeeSuppressed,
    !(quote.status === "approved" && storedRows!.initialized),
  );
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
    ? quote.status === "approved" && previousCalculation
      ? ensureCastingFeeRow(previousRows, fields, material, style, false, false)
      : previousRows.length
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

