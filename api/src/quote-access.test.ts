import assert from 'node:assert/strict'
import test from 'node:test'
import { canCreateQuote, getQuoteScope, quoteBelongsToScope, quoteCanWrite, quoteCanCopy, quoteCanDelete, quoteCanEditImages, quoteCanReplaceCadImages, quoteCanEditMaterialStyle, quoteCanSelectKGoldPlainChain, quoteCanSync, quoteScopeCondition } from './quote-access.js'

function poolFor(roles: string[], accessibleQuoteIds: string[] = [], writableQuoteIds: string[] = []) {
  return {
    query: async (sql: string, values?: string[]) => {
      if (sql.includes('FROM permission_policies p')) {
        if (sql.includes('p.role_code = $2')) {
          const role = String(values?.[1] ?? '')
          return role ? { rows: [{ role_code: role }] } : { rows: [] }
        }
        return { rows: roles.map((code) => ({ code })) }
      }
      if (sql.includes('role_assignments')) return { rows: roles.map((code) => ({ code })) }
      const quoteId = values?.[0]
      const writable = sql.includes('can_write = true')
      return { rows: (writable ? writableQuoteIds : accessibleQuoteIds).includes(quoteId ?? '') ? [{}] : [] }
    },
  } as never
}

test('salesperson scope is limited to the current union_id across every status', async () => {
  const pool = poolFor(['sales'])
  const scope = await getQuoteScope(pool, { userId: 'user-1', unionId: 'on_self' })

  assert.equal(scope.hasSalesRole, true)
  assert.equal(scope.hasQuoterRole, false)
  assert.equal(await quoteBelongsToScope(pool, scope, { id: 'quote-other', owner_id: 'other-user', payload: { fields: { 业务员: [{ id: 'on_other' }] } } }), false)
  assert.equal(await quoteBelongsToScope(pool, scope, { id: 'quote-self', owner_id: 'other-user', payload: { fields: { 业务员: [{ id: 'on_self' }] } } }), true)
  assert.equal(await quoteBelongsToScope(pool, scope, { id: 'quote-owner', owner_id: 'user-1', payload: { fields: {} } }), true)
})

test('malformed quote payload roots do not grant role scope', async () => {
  const pool = poolFor(['sales', 'quoter'])
  const scope = await getQuoteScope(pool, { userId: 'user-1', unionId: 'ou_self' })
  const malformed = { id: 'quote-malformed', status: 'quote_review', owner_id: 'other-user', payload: [] }

  assert.equal(await quoteBelongsToScope(pool, scope, malformed), false)
  assert.equal(await quoteCanWrite(pool, scope, malformed), false)
})

test('acting role replaces the actual super-admin role scope', async () => {
  const pool = poolFor(['super_admin'])
  const scope = await getQuoteScope(pool, { userId: 'admin-user', unionId: 'ou_admin', actingAsRole: 'sales' })

  assert.equal(scope.isSuperAdmin, false)
  assert.equal(scope.hasSalesRole, true)
  assert.equal(scope.hasQuoterRole, false)
})

test('sales, quoters and super admins can edit quote material and style', async () => {
  const sales = await getQuoteScope(poolFor(['sales']), { userId: 'sales-user', unionId: 'ou_sales' })
  const quoter = await getQuoteScope(poolFor(['quoter']), { userId: 'quoter-user', unionId: 'ou_quoter' })
  const admin = await getQuoteScope(poolFor(['super_admin']), { userId: 'admin-user', unionId: 'ou_admin' })
  const actingSales = await getQuoteScope(poolFor(['super_admin']), { userId: 'admin-user', unionId: 'ou_admin', actingAsRole: 'sales' })
  const none = await getQuoteScope(poolFor([]), { userId: 'user-none', unionId: 'ou_none' })
  assert.equal(quoteCanEditMaterialStyle(sales), true)
  assert.equal(quoteCanEditMaterialStyle(quoter), true)
  assert.equal(quoteCanEditMaterialStyle(admin), true)
  assert.equal(quoteCanEditMaterialStyle(actingSales), true)
  assert.equal(quoteCanEditMaterialStyle(none), false)
})

test('only the sales role can create quotations', async () => {
  const adminScope = await getQuoteScope(poolFor(['super_admin']), { userId: 'admin-user', unionId: 'ou_admin' })
  const salesScope = await getQuoteScope(poolFor(['sales']), { userId: 'sales-user', unionId: 'ou_sales' })
  const quoterScope = await getQuoteScope(poolFor(['quoter']), { userId: 'quoter-user', unionId: 'ou_quoter' })
  const dualScope = await getQuoteScope(poolFor(['sales', 'quoter']), { userId: 'dual-user', unionId: 'on_dual' })

  assert.equal(canCreateQuote(adminScope), false)
  assert.equal(canCreateQuote(salesScope), true)
  assert.equal(canCreateQuote(quoterScope), false)
  assert.equal(canCreateQuote(dualScope), true)
  assert.equal(dualScope.hasSalesRole, true)
  assert.equal(dualScope.hasQuoterRole, true)
  assert.equal(quoteCanSync(dualScope), true)
})

test('only quoter or super admin can sync quotes', async () => {
  const adminScope = await getQuoteScope(poolFor(['super_admin']), { userId: 'admin-user', unionId: 'ou_admin' })
  const salesScope = await getQuoteScope(poolFor(['sales']), { userId: 'sales-user', unionId: 'ou_sales' })
  const quoterScope = await getQuoteScope(poolFor(['quoter']), { userId: 'quoter-user', unionId: 'ou_quoter' })
  const actingSales = await getQuoteScope(poolFor(['super_admin']), { userId: 'admin-user', unionId: 'ou_admin', actingAsRole: 'sales' })
  const actingQuoter = await getQuoteScope(poolFor(['super_admin']), { userId: 'admin-user', unionId: 'ou_admin', actingAsRole: 'quoter' })

  assert.equal(quoteCanSync(adminScope), true)
  assert.equal(quoteCanSync(salesScope), false)
  assert.equal(quoteCanSync(quoterScope), true)
  assert.equal(quoteCanSync(actingSales), false)
  assert.equal(quoteCanSync(actingQuoter), true)
  assert.equal(quoteCanSelectKGoldPlainChain(adminScope), true)
  assert.equal(quoteCanSelectKGoldPlainChain(salesScope), false)
  assert.equal(quoteCanSelectKGoldPlainChain(quoterScope), true)
  assert.equal(quoteCanSelectKGoldPlainChain(actingSales), false)
  assert.equal(quoteCanSelectKGoldPlainChain(actingQuoter), true)
})

test('product images are editable only in business confirmation and returned status', () => {
  assert.equal(quoteCanEditImages({ status: 'business_confirmation' }), true)
  assert.equal(quoteCanEditImages({ status: 'returned' }), true)
  assert.equal(quoteCanEditImages({ status: 'quote_review' }), false)
  assert.equal(quoteCanEditImages({ status: 'approved' }), false)
})

test('CAD replacement requires the active design developer identity and an unsubmitted quote', async () => {
  const calls: unknown[][] = []
  const pool = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push(values)
      assert.match(sql, /r.code = 'design_dev'/)
      return values[0] === 'developer' && values[1] === 'on_developer' ? { rows: [{ id: 'developer' }] } : { rows: [] }
    },
  } as never
  const developer = { userId: 'developer', unionId: 'on_developer' }
  assert.equal(await quoteCanReplaceCadImages(pool, developer, { status: 'business_confirmation' }), true)
  assert.equal(await quoteCanReplaceCadImages(pool, developer, { status: 'returned' }), true)
  assert.equal(await quoteCanReplaceCadImages(pool, developer, { status: 'quote_review' }), false)
  assert.equal(await quoteCanReplaceCadImages(pool, developer, { status: 'approved' }), false)
  assert.equal(await quoteCanReplaceCadImages(pool, { userId: 'other', unionId: 'on_other' }, { status: 'business_confirmation' }), false)
  assert.equal(await quoteCanReplaceCadImages(pool, { userId: null, unionId: 'on_developer' }, { status: 'business_confirmation' }), false)
  assert.deepEqual(calls, [
    ['developer', 'on_developer'], ['developer', 'on_developer'], ['other', 'on_other'],
  ])
})

test('salesperson can write only business-confirmation and returned quotes', async () => {
  const pool = poolFor(['sales'])
  const scope = await getQuoteScope(pool, { userId: 'user-1', unionId: 'ou_self' })
  const own = { id: 'quote-self', owner_id: 'user-1', payload: {} }

  assert.equal(await quoteCanWrite(pool, scope, { ...own, status: 'business_confirmation' }), true)
  assert.equal(await quoteCanWrite(pool, scope, { ...own, status: 'returned' }), true)
  assert.equal(await quoteCanWrite(pool, scope, { ...own, status: 'quote_review' }), false)
  assert.equal(await quoteCanWrite(pool, scope, { ...own, status: 'approved' }), false)
})

test('salesperson copy/delete permissions require own quote and status', () => {
  const scope = { userId: 'user-1', unionId: 'sales-1', isSuperAdmin: false, hasSalesRole: true, hasQuoterRole: false }
  const own = { owner_id: 'user-1', status: 'business_confirmation', payload: {} }
  assert.equal(quoteCanCopy(scope, own), true)
  assert.equal(quoteCanDelete(scope, own), true)
  assert.equal(quoteCanDelete(scope, { ...own, status: 'returned' }), true)
  assert.equal(quoteCanDelete(scope, { ...own, status: 'quote_review' }), false)
  assert.equal(quoteCanDelete(scope, { ...own, status: 'approved' }), false)
  assert.equal(quoteCanCopy(scope, { ...own, owner_id: 'user-2' }), false)
  assert.equal(quoteCanCopy({ ...scope, hasSalesRole: false }, own), false)
})

test('super admins can copy and delete quotes without a sales role', () => {
  const scope = { userId: 'admin', unionId: 'admin-union', isSuperAdmin: true, hasSalesRole: false, hasQuoterRole: false }
  const quote = { owner_id: 'someone-else', status: 'business_confirmation', payload: {} }
  assert.equal(quoteCanCopy(scope, quote), true)
  assert.equal(quoteCanDelete(scope, quote), true)
})

test('former quoter cannot read or write a transferred record with a historical grant', async () => {
  const pool = poolFor(['quoter'], ['quote-transferred'], [])
  const scope = await getQuoteScope(pool, { userId: 'user-1', unionId: 'on_original' })

  for (const status of ['quote_review', 'approved', 'returned']) {
    const quote = { id: 'quote-transferred', status, payload: { fields: { 报价员: [{ id: 'on_current' }] } } }
    assert.equal(await quoteBelongsToScope(pool, scope, quote), false)
    assert.equal(await quoteCanWrite(pool, scope, quote), false)
  }
  assert.equal(await quoteBelongsToScope(pool, scope, { id: 'quote-unassigned', payload: {} }), false)
})

test('current quoter keeps read access after return without regaining write access', async () => {
  const pool = poolFor(['quoter'], ['quote-returned'])
  const scope = await getQuoteScope(pool, { userId: 'user-2', unionId: 'on_current' })
  const quote = { id: 'quote-returned', status: 'returned', payload: { fields: { 报价员: [{ id: 'on_current' }] } } }
  assert.equal(await quoteBelongsToScope(pool, scope, quote), true)
  assert.equal(await quoteCanWrite(pool, scope, quote), false)
})

test('quoter cannot access a business-confirmation quote with a stale access row', async () => {
  const pool = poolFor(['quoter'], ['quote-pending'], ['quote-pending'])
  const scope = await getQuoteScope(pool, { userId: 'user-1', unionId: 'ou_original' })
  const quote = { id: 'quote-pending', status: 'business_confirmation', payload: {} }

  assert.equal(await quoteBelongsToScope(pool, scope, quote), false)
  assert.equal(await quoteCanWrite(pool, scope, quote), false)
})

test('current quoter can read and write assigned quote', async () => {
  const pool = poolFor(['quoter'], ['quote-current'], ['quote-current'])
  const scope = await getQuoteScope(pool, { userId: 'user-2', unionId: 'ou_current' })

  assert.equal(await quoteBelongsToScope(pool, scope, { id: 'quote-current', payload: {} }), true)
  assert.equal(await quoteCanWrite(pool, scope, { id: 'quote-current', payload: {} }), true)
})

test('assigned quoter can read and write a quote under review without a stale access row', async () => {
  const pool = poolFor(['quoter'])
  const scope = await getQuoteScope(pool, { userId: 'user-2', unionId: 'on_current' })
  const quote = { id: 'quote-review', status: 'quote_review', payload: { fields: { 报价员: [{ id: 'on_current' }] } } }

  assert.equal(await quoteBelongsToScope(pool, scope, quote), true)
  assert.equal(await quoteCanWrite(pool, scope, quote), true)
})

test('quotation SQL scope is parameterized for sales and quoter access', () => {
  const values: string[] = []
  const condition = quoteScopeCondition(
    { userId: 'user-1', unionId: 'ou_self', isSuperAdmin: false, hasSalesRole: true, hasQuoterRole: true },
    (value) => { values.push(value); return `$${values.length}` },
  )
  assert.match(condition ?? '', /\(q\.owner_id = \$1 OR .+业务员.+= \$2\)/)
  assert.match(condition ?? '', /报价员/)
  assert.match(condition ?? '', /qqa\.can_write = true/)
  assert.match(condition ?? '', /LIKE 'ou_%'/)
  assert.deepEqual(values, ['user-1', 'ou_self', 'ou_self', 'ou_self'])
})

test('authorization SQL never falls back to an explicitly typed open_id', () => {
  const condition = quoteScopeCondition(
    { userId: null, unionId: 'ou_self', isSuperAdmin: false, hasSalesRole: true, hasQuoterRole: false },
    () => '$1',
  )
  assert.match(condition ?? '', /id_type/)
  assert.match(condition ?? '', /idType/)
  assert.match(condition ?? '', /= 'union_id'/)
  assert.match(condition ?? '', /LIKE 'ou_%'/)
})

test('quoteScopeCondition avoids duplicating test-record predicate when caller supplies list test fence', () => {
  const withDefault = quoteScopeCondition(
    { userId: 'user-1', unionId: 'on_sales', isSuperAdmin: false, hasSalesRole: true, hasQuoterRole: false },
    () => '$1',
  )
  assert.match(withDefault ?? '', /testRecordOwnerUnionId/)

  const withoutDuplicate = quoteScopeCondition(
    { userId: 'user-1', unionId: 'on_sales', isSuperAdmin: false, hasSalesRole: true, hasQuoterRole: false },
    () => '$1',
    { includeTestAccess: false },
  )
  assert.doesNotMatch(withoutDuplicate ?? '', /testRecordOwnerUnionId/)
  assert.match(withoutDuplicate ?? '', /q\.owner_id = \$1/)

  const adminWithoutDuplicate = quoteScopeCondition(
    { userId: 'user-1', unionId: 'on_admin', isSuperAdmin: true, hasSalesRole: false, hasQuoterRole: false },
    () => '$1',
    { includeTestAccess: false },
  )
  assert.equal(adminWithoutDuplicate, null)

  const quoterCondition = quoteScopeCondition(
    { userId: 'user-2', unionId: 'on_quoter', isSuperAdmin: false, hasSalesRole: false, hasQuoterRole: true },
    () => '$1',
    { includeTestAccess: false },
  )
  assert.match(quoterCondition ?? '', /q\.status <> 'business_confirmation'/)
  assert.match(quoterCondition ?? '', /qqa\.quoter_union_id = \$1 AND qqa\.can_write = true/)
})
