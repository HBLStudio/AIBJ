import assert from 'node:assert/strict'
import test from 'node:test'
import { productSortScrollStep, reorderProducts } from './newQuoteProductOrder'

test('moves entire products before and after a target without changing their fields or images', () => {
  const products = ['a', 'b', 'c', 'd'].map((id) => ({ id, customer: id, images: [{ id: `${id}-image` }] }))
  const reordered = reorderProducts(products, 'a', { id: 'c', after: true })
  assert.deepEqual(reordered.map((product) => product.id), ['b', 'c', 'a', 'd'])
  assert.equal(reordered[2], products[0])
  assert.equal(reordered[2].images, products[0].images)
  assert.deepEqual(reorderProducts(products, 'd', { id: 'b', after: false }).map((product) => product.id), ['a', 'd', 'b', 'c'])
  assert.deepEqual(reorderProducts(products, 'a', { id: 'd', after: false }).map((product) => product.id), ['b', 'c', 'a', 'd'])
  assert.deepEqual(reorderProducts(products, 'c', { id: 'a', after: true }).map((product) => product.id), ['a', 'c', 'b', 'd'])
  assert.deepEqual(products.map((product) => product.id), ['a', 'b', 'c', 'd'])
})

test('ignores stale IDs, self drops, adjacent no-op drops, and empty lists', () => {
  const products = [{ id: 'a' }, { id: 'b' }]
  assert.equal(reorderProducts(products, 'missing', { id: 'b', after: false }), products)
  assert.equal(reorderProducts(products, 'a', { id: 'missing', after: true }), products)
  assert.equal(reorderProducts(products, 'a', { id: 'a', after: true }), products)
  assert.equal(reorderProducts(products, 'a', { id: 'b', after: false }), products)
  assert.equal(reorderProducts(products, 'b', { id: 'a', after: true }), products)
  const empty: { id: string }[] = []
  assert.equal(reorderProducts(empty, 'a', { id: 'b', after: true }), empty)
})

test('scrolls only near the inside edges of the modal scroll area', () => {
  assert.equal(productSortScrollStep(100, 100, 500), -14)
  assert.equal(productSortScrollStep(500, 100, 500), 14)
  assert.equal(productSortScrollStep(300, 100, 500), 0)
  assert.equal(productSortScrollStep(99, 100, 500), 0)
  assert.equal(productSortScrollStep(501, 100, 500), 0)
  assert.equal(productSortScrollStep(100, 100, 100), 0)
  assert.ok(productSortScrollStep(125, 100, 500) < 0)
  assert.ok(productSortScrollStep(475, 100, 500) > 0)
})
