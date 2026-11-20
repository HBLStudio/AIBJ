# Public Labor API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a token-authenticated AIBJ public endpoint that creates exactly one design-development labor confirmation through the existing transaction workflow.

**Architecture:** Share configured external-token parsing between the quote and labor public routes. Add a strict multipart adapter for one labor order, and let the existing local labor transaction accept either its current cookie session or a trusted token identity that is reloaded and reauthorized inside the transaction.

**Tech Stack:** TypeScript, Fastify, Zod, PostgreSQL, existing `@fastify/multipart` and Node test runner.

**Spec:** `docs/superpowers/specs/2026-11-20-public-labor-api-design.md`

## Global Constraints

- Reuse `PUBLIC_QUOTE_API_TOKENS`; never log or return a Bearer token, Cookie, or full `union_id`.
- The public labor endpoint always uses `origin=design_dev` and server-fixed `不锈钢` material; it never routes by SKU.
- Reuse `createLocalLaborEntries`, `design_dev_order_requests`, and existing image storage; do not create a quote placeholder or production order.
- Unknown request fields and unknown/unreferenced image files must fail explicitly.
- Preserve all unrelated working-tree changes and do not publish without a separate explicit request.

## Review Focus

- Permission revoked or token-bound account deactivated between route authorization and transaction commit: add a transaction-time reauthorization test that verifies no inserts commit.
- Same key with changed fee, note, or image metadata/bytes: add fingerprint tests covering each newly supported field and file content.
- Duplicate, missing, or unused multipart files: add route tests that prove rejection occurs before transaction start.
- User-supplied `labor_fee`, `plate_fee`, `silver_price`, or `moissanite_fee`: add strict-schema tests that return an unsupported-field error without creating records.
- Public quote and cookie labor routes: retain regression tests for both existing entry points after shared-auth and service changes.

---

### Task 1: Share External Token Authentication

**Files:**
- Create: `api/src/public-api-auth.ts`
- Create: `api/src/public-api-auth.test.ts`
- Modify: `api/src/public-quote-api.ts`

**Interfaces:**
- Produces `resolveExternalApiIdentity(request, config, pool)` returning `{app, user}` or a typed configuration, bearer, or active-identity error.
- The helper validates token format and constant-time equality, verifies unique configured apps/secrets and active `unionId` binding, and does not enforce a product-domain permission.

- [x] Write tests for malformed token configuration, invalid bearer, inactive/missing user, and valid fixed identity.
- [x] Run `node --import tsx --test api/src/public-api-auth.test.ts` and confirm the new tests fail.
- [x] Implement the shared identity helper and refactor `public-quote-api.ts` to preserve its existing quote-scope permission response.
- [x] Run the new helper tests and `node --import tsx --test api/src/public-quote-api.test.ts`.

### Task 2: Reauthorize Trusted Identity in Labor Transaction

**Files:**
- Modify: `api/src/design-dev-orders.ts`
- Modify: `api/src/local-labor-entry-create.ts`
- Modify: `api/src/design-dev-orders.test.ts`
- Modify: `api/src/production-labor-create.test.ts`

**Interfaces:**
- Add an optional `trustedExternalIdentity` to `createLocalLaborEntries` containing `{app, user: SessionUser}`; absent means the existing cookie-session path.
- Add `customerName` and `businessNote` to the internal order type and include them in the fingerprint; keep `remark` as the current supplier remark.
- During each authorization checkpoint, external identities are reloaded by active `userId` and matching `unionId`, then current roles, origin permission, and `labor.design_dev_order.create` are checked through the transaction client.

- [x] Add tests that the new fields affect fingerprints and their payload fields are stored separately from supplier-note comments.
- [x] Add transaction tests showing an inactive or unauthorized token user is rejected before commit.
- [x] Implement the trusted-identity branch while retaining session revalidation for the existing route.
- [x] Run design-development parsing and local labor creation tests.

### Task 3: Implement Strict Public Labor Multipart Route

**Files:**
- Create: `api/src/public-labor-api.ts`
- Create: `api/src/public-labor-api.test.ts`
- Modify: `api/src/app.ts`

**Interfaces:**
- Register `POST /api/public/labor-fee-confirmations/design-dev-orders`.
- Multipart requires one `orders` field containing a one-item array; accept unique image files referenced exactly by `imageFields` and optional `cadImageFields`.
- Response is `{app, requestId, created, records:[{entityType, orderId, sku, material, status, syncStatus, productImageCount, cadImageCount}]}`.

- [x] Add route tests for auth, order type and SKU validation, unknown/unsupported fields, exact image references, image limits, required idempotency, single-order response, and same-Key replay/conflict.
- [x] Run the route tests to confirm they fail before implementation.
- [x] Implement strict schema/multipart validation, pre-transaction domain authorization, response mapping, and status-code mapping; call `createLocalLaborEntries` with `origin=design_dev` and trusted token identity.
- [x] Register the route and run the route tests plus existing quote and labor route tests.

### Task 4: Document Final Contract and Verify

**Files:**
- Modify: `docs/公网报价API.md`
- Modify: `docs/开发文档.md`
- Modify: `docs/会话与决策记录.md`

- [x] Document the public labor route, exact field mapping, strict unsupported-field behavior, image limits, response/status meanings, auth/permission rules, and global idempotency retention behavior.
- [x] Record that no migration, deployment, or live public creation was performed.
- [x] Run the public-labor, public-quote, local labor creation, design-development, typecheck, relevant ESLint, and `git diff --check` checks.
- [x] Review the final diff to ensure unrelated dirty files and `.env` are untouched.
