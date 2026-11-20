# Jewelry AI Public Labor API Design

## Intent

Add a server-to-server endpoint for Jewelry AI to create one stainless-steel design-development labor confirmation per request. It must use the existing design-development labor workflow, fixed token-bound AIBJ user, image storage, supplier validation, transaction, audit, and idempotency behavior. The quote endpoint remains an independent quote-creation path.

## Goals

- Add `POST /api/public/labor-fee-confirmations/design-dev-orders` using the existing `PUBLIC_QUOTE_API_TOKENS` server configuration.
- Require a public Bearer token, `Idempotency-Key`, one `orders` JSON entry, and at least one `imageFields` product image. `cadImageFields` is optional.
- Authorize the fixed token user using current active account, labor workspace, `design_dev` origin, and `labor.design_dev_order.create` policy checks both before parsing and again inside the creation transaction.
- Persist the record through `createLocalLaborEntries`; do not create a `quotes` record or decide a destination from SKU.
- Reject unknown JSON fields, duplicate or unreferenced file fields, and missing image references instead of silently dropping submitted data.
- Return the `labor_fee_confirmations.id` as `orderId`, with SKU, fixed material, initial status, local `syncStatus`, and image counts.
- Update the public API, development, and session decision documentation with the implemented contract and validation.

## Non-goals

- No SKU-prefix routing or SKU/material validation beyond the existing required SKU field.
- No production-order creation, quote placeholder, state query endpoint, callback, API deployment, Token disclosure, or new dependency.
- No speculative fee storage or changes to existing quote semantics.

## Approaches

1. **Thin public adapter over the existing labor creation transaction (selected).** Share external token parsing with the quote API, check labor permissions for the token-bound user, and extend the existing transaction service to revalidate a trusted external identity. This keeps image storage, supplier roster validation, audit, and the existing durable idempotency table in one workflow. The user requested the handoff implementation, which specifies this reuse.
2. Duplicate the labor creation SQL inside a new public route. Rejected because it would create a second path for file cleanup, transaction rollback, supplier validation, ownership, audit, and idempotency, with no business benefit.

## Contract Decisions

- A request contains exactly one order. `orderType` is required and must be `样品` or `大货`; no default is inferred.
- The server fixes material to `不锈钢`; an optional `material` value is accepted only when exactly `不锈钢`.
- SKU is required and limited to 200 characters. Style remains optional and follows the existing AIBJ option list. Production requirements are optional and limited to 8,000 characters.
- `customerName` is stored in the labor record's `客户名称`; `businessNote` is stored in `业务备注`; `supplierRemark` creates the existing supplier-visible remark comment. Generic `remark` is rejected so it cannot be mistaken for a business note.
- `orderQuantity` is an optional non-negative numeric string. `unitPrice` is an optional non-negative numeric string and keeps the current AIBJ meaning: it is saved as `单价` and the labor confirmation's `final_price`. It is not an alias for a Jewelry AI `labor_fee` field.
- Supplier is optional; a supplied supplier must exist in the supplier roster. Gram weight is optional and stored as `克重`.
- Each of `imageFields` and `cadImageFields` accepts at most 10 unique field names. At least one product image is required. Each file must have an `image/*` MIME type, be at most 16 MiB, and all files together at most 128 MiB. Only referenced file fields are accepted; all references must resolve.
- `plate_fee`, `silver_price`, and `moissanite_fee` have no confirmed AIBJ field mapping for this creation flow and are rejected as unsupported. They must not be silently discarded or merged into another amount or production requirement.
- Idempotency uses the existing global `design_dev_order_requests` key space, shared with current design-development order submissions. The same key, bound user, and canonical request fingerprint returns the original order ID; changed content or user returns `409`. The current table has no automated expiration.
- `syncStatus: "synced"` describes the existing local-entry workflow value; it does not mean Feishu synchronization or labor approval completed. HTTP 200 means the local transaction committed or an existing idempotent result was recovered.

## Constraints

- Token identity is a fixed active local user selected by `unionId`; no request parameter may change ownership or use `open_id`.
- The transaction must recheck the user remains active and still holds labor workspace, design-development-origin, and create-action permissions.
- No database migration is expected: the existing idempotency table and local labor records are sufficient.
- The existing quote route remains backward compatible and keeps its quote-create permission check.
- The change is local only unless the user separately requests publication.

## Acceptance

- Authorization rejects missing/invalid token, missing/inactive bound user, missing design-development role, missing labor workspace access, and missing create policy.
- A request that loses account activity or required authorization before the transaction commit writes no labor or related record.
- Valid requests create one labor confirmation and existing related records; no `quotes` placeholder or `production_orders` row is created.
- Order type, SKU, customer, style, production requirements, quantity, unit price, weight, notes, products, and CAD images preserve the agreed mappings, including zero values.
- Missing, duplicate, unreferenced, or unknown image references fail before database writes; unknown fields fail with an explicit unsupported-field response.
- Same-Key replay returns the same `orderId`; changed fields or file bytes return `409`; transaction failure rolls back database changes and removes written files.
- Existing cookie-authenticated design-development creation and public quote creation keep their behavior.
