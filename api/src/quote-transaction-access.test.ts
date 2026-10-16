import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('locked quote writes use their transaction connection for permission checks', async () => {
  for (const file of ['quotes.ts', 'quote-image-routes.ts']) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8')
    const start = source.indexOf("await client.query('BEGIN')")
    const end = source.indexOf("await client.query('COMMIT')", start)
    assert.ok(start >= 0 && end > start)
    const transaction = source.slice(start, end)
    assert.match(transaction, /quoteBelongsToScope\(client, scope, lockedQuote\)/)
    assert.match(transaction, /quoteCanWrite\(client, scope, lockedQuote\)/)
    assert.doesNotMatch(transaction, /quote(?:BelongsToScope|CanWrite)\(pool,/)
  }
})
