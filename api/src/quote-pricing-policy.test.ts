import assert from "node:assert/strict";
import test from "node:test";
import { getPricingPermissions, keepLocalQuotePricingFields, normalizeLinks, pricingInputSchema, quoteFollowsActiveSilverPrice, silverPriceSchema } from "./quote-pricing-policy.js";
import type { QuoteScope } from "./quote-access.js";

function scope(overrides: Partial<QuoteScope>): QuoteScope {
  return {
    userId: "user-1",
    isSuperAdmin: false,
    hasSalesRole: false,
    hasQuoterRole: false,
    ...overrides,
  } as QuoteScope;
}

test("normalizes links and rejects duplicates or unsafe protocols", () => {
  assert.deepEqual(normalizeLinks(["example.com", "https://aibj.example/path"]), ["https://example.com", "https://aibj.example/path"]);
  assert.throws(() => normalizeLinks(["example.com", "https://example.com"]), /quote_links_duplicate/);
  assert.throws(() => normalizeLinks(["javascript:alert(1)"]), /quote_links_invalid/);
  assert.throws(() => normalizeLinks(["javascript:123"]), /quote_links_invalid/);
  assert.throws(() => normalizeLinks(["data:text/html,<script>alert(1)</script>"]), /quote_links_invalid/);
});

test("pricing schemas reject unknown fields and only accept a silver price", () => {
  assert.equal(pricingInputSchema.safeParse({ silverPrice: "12.5", extra: true }).success, false);
  assert.equal(silverPriceSchema.safeParse({ price: "12" }).success, true);
  assert.equal(silverPriceSchema.safeParse({ price: "", effectiveFrom: "2026-09-02" }).success, false);
});

test("pricing permissions separate sales editing from protected links and prices", () => {
  assert.deepEqual(getPricingPermissions(scope({ hasSalesRole: true }), true), {
    canEdit: true,
    canEditLinks: false,
    canEditGoldPrice: false,
    canEditSilverPrice: false,
    showLinks: false,
    canManageSilverPrice: false,
  });
  assert.equal(getPricingPermissions(scope({ hasQuoterRole: true }), true).showLinks, true);
  assert.equal(getPricingPermissions(scope({ hasQuoterRole: true }), true).canEditSilverPrice, true);
});

test("keeps local jewelry pricing fields when Feishu inbound is empty", () => {
  const incoming: Record<string, unknown> = { 材质: "18K", 款式: "戒指" };
  keepLocalQuotePricingFields(incoming, {
    足金金价: "780",
    银价: "16",
    银价来源: "manual",
    报价数量: "2",
    链接: ["https://example.com"],
    半成品重量: "1.2",
  });
  assert.equal(incoming.足金金价, "780");
  assert.equal(incoming.银价, "16");
  assert.equal(incoming.银价来源, "manual");
  assert.equal(incoming.报价数量, "2");
  assert.deepEqual(incoming.链接, ["https://example.com"]);
  assert.equal(incoming.半成品重量, "1.2");
});

test("does not overwrite inbound jewelry pricing fields that Feishu already has", () => {
  const incoming: Record<string, unknown> = { 足金金价: "800", 报价数量: "3" };
  keepLocalQuotePricingFields(incoming, { 足金金价: "780", 报价数量: "2" });
  assert.equal(incoming.足金金价, "800");
  assert.equal(incoming.报价数量, "3");
});

test("approved quotes do not follow the live silver price", () => {
  assert.equal(quoteFollowsActiveSilverPrice("business_confirmation", "auto"), true);
  assert.equal(quoteFollowsActiveSilverPrice("quote_review", "auto"), true);
  assert.equal(quoteFollowsActiveSilverPrice("returned", "auto"), true);
  assert.equal(quoteFollowsActiveSilverPrice("approved", "auto"), false);
  assert.equal(quoteFollowsActiveSilverPrice("approved", "manual"), false);
  assert.equal(quoteFollowsActiveSilverPrice("quote_review", "manual"), false);
});
