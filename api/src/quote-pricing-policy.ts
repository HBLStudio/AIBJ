import { z } from "zod";
import type { QuoteScope } from "./quote-access.js";

export function readSilverPriceIdempotencyKey(value: string | string[] | undefined) {
  if (value === undefined) return null
  if (Array.isArray(value) || !/^[-A-Za-z0-9._:]{1,200}$/.test(value.trim())) throw new Error('silver_price_idempotency_key_invalid')
  return value.trim()
}

export const pricingInputSchema = z.object({
  silverPrice: z.string().trim().max(40).refine((value) => !value || /^\d+(?:\.\d+)?$/.test(value), "decimal_invalid").optional(),
  goldPrice: z.string().trim().max(40).refine((value) => !value || /^\d+(?:\.\d+)?$/.test(value), "decimal_invalid").optional(),
  quoteQuantity: z.string().trim().max(40).refine((value) => !value || /^\d+$/.test(value), "integer_invalid").optional(),
  links: z.array(z.string().trim().min(1).max(1_000)).max(20).optional(),
  useActiveSilverPrice: z.boolean().optional(),
}).strict();

export const silverPriceSchema = z.object({
  price: z.string().trim().max(40).refine((value) => !value || /^\d+(?:\.\d+)?$/.test(value), "decimal_invalid").refine(Boolean, "price_required"),
}).strict();

export const QUOTE_PRICING_VALIDATION_ERRORS = new Set([
  "quote_not_found",
  "quote_links_invalid",
  "quote_links_duplicate",
  "silver_price_not_supported",
  "gold_price_not_supported",
  "quote_stone_weight_required",
  "quote_casting_weight_invalid",
]);

export const QUOTE_LOCAL_PRICING_FIELDS = ["足金金价", "银价", "银价来源", "报价数量", "链接", "半成品重量"] as const;

function pricingFieldEmpty(value: unknown) {
  if (value == null) return true;
  if (typeof value === "string" && !value.trim()) return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

export function keepLocalQuotePricingFields(incoming: Record<string, unknown>, previous: Record<string, unknown>) {
  for (const key of QUOTE_LOCAL_PRICING_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(previous, key)) continue;
    if (pricingFieldEmpty(incoming[key])) incoming[key] = previous[key];
  }
}

export function numericText(value: unknown) {
  const text = String(value ?? "").trim();
  return /^\d+(?:\.\d+)?$/.test(text) ? text : "";
}

export function normalizedLinks(value: unknown) {
  const raw = Array.isArray(value) ? value : typeof value === "string" && value.trim() ? [value] : [];
  return raw.flatMap((item) => typeof item === "string" && item.trim() ? [item.trim()] : []);
}

export function normalizeLinks(value: string[]) {
  const links = value.map((item) => {
    const raw = item.trim();
    const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      throw new Error("quote_links_invalid");
    }
    if (!/^https?:$/.test(url.protocol)) throw new Error("quote_links_invalid");
    return candidate;
  });
  if (new Set(links).size !== links.length) throw new Error("quote_links_duplicate");
  return links;
}

export function canEditQuotePricing(scope: QuoteScope) {
  return scope.isSuperAdmin || scope.hasSalesRole || scope.hasQuoterRole || Boolean(scope.hasWorkspaceEditor);
}

export function canManageSilverPrice(scope: QuoteScope) {
  return scope.isSuperAdmin || scope.hasQuoterRole;
}

export function quoteFollowsActiveSilverPrice(status?: string, source?: string) {
  return source !== "manual" && status !== "approved";
}

export function getPricingPermissions(scope: QuoteScope, quoteWritable: boolean) {
  const canEdit = canEditQuotePricing(scope) && quoteWritable;
  const canEditLinks = canEdit && (scope.isSuperAdmin || scope.hasQuoterRole || Boolean(scope.hasWorkspaceEditor));
  const canEditGoldPrice = canEditLinks;
  const canEditSilverPrice = canEditLinks;
  const showLinks = scope.isSuperAdmin || scope.hasQuoterRole || Boolean(scope.hasWorkspaceEditor);
  return { canEdit, canEditLinks, canEditGoldPrice, canEditSilverPrice, showLinks, canManageSilverPrice: canManageSilverPrice(scope) };
}
