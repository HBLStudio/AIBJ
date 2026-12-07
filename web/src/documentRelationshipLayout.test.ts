import assert from 'node:assert/strict'
import test from 'node:test'
import type { DocumentNode, DocumentRelationshipGraph } from '../../shared/document-relationships'
import {
  chooseRelationshipLabelPosition, filterDocumentRelationshipGraph, type RelationshipLabelRect,
} from './documentRelationshipLayout'

const node = (kind: DocumentNode['kind'], id: string): DocumentNode => ({ kind, id, businessId: id, sku: 'SKU-1' })

const production = node('production', 'production-1')
const quote = node('quotation', 'quote-1')
const labor = node('labor', 'labor-1')
const copiedQuote = node('quotation', 'quote-copied')

const graph: DocumentRelationshipGraph = {
  root: production,
  nodes: [production, quote, labor, copiedQuote],
  edges: [
    { from: quote, to: production, relations: ['quote_order'] },
    { from: production, to: labor, relations: ['production_labor'] },
    { from: production, to: copiedQuote, relations: ['quote_copy', 'quote_sync'] },
  ],
}

test('隐藏关系后移除对应连线及只由它连接的单据', () => {
  const filtered = filterDocumentRelationshipGraph(graph, new Set(['quote_order']), production)
  assert.deepEqual(filtered.nodes.map(({ id }) => id).sort(), ['labor-1', 'production-1', 'quote-copied'])
  assert.equal(filtered.edges.some(({ relations }) => relations.includes('quote_order')), false)
})

test('同一条连线上的多个关系分别开关，全部关闭时才移除连线', () => {
  const oneHidden = filterDocumentRelationshipGraph(graph, new Set(['quote_copy']), production)
  const copiedEdge = oneHidden.edges.find(({ to }) => to.id === 'quote-copied')
  assert.deepEqual(copiedEdge?.relations, ['quote_sync'])

  const allHidden = filterDocumentRelationshipGraph(graph, new Set(['quote_copy', 'quote_sync', 'quote_order', 'production_labor']), production)
  assert.deepEqual(allHidden.nodes.map(({ id }) => id), ['production-1'])
  assert.deepEqual(allHidden.edges, [])
})

test('关系名称相互靠近时保留可读间距，不叠放在一起', () => {
  const occupied: RelationshipLabelRect[] = []
  const first = chooseRelationshipLabelPosition([{ x: 100, y: 100 }], '复制报价', occupied, [])
  const second = chooseRelationshipLabelPosition([
    { x: 100, y: 127 }, { x: 100, y: 68 }, { x: 100, y: 132 }, { x: 56, y: 127 },
  ], '关联报价', occupied, [])
  assert.notDeepEqual(first, second)
  const verticalGap = Math.abs(first.y - second.y)
  assert.ok(verticalGap >= 28 || Math.abs(first.x - second.x) >= 44, `关系名称间距不足：${JSON.stringify({ first, second })}`)
})

test('关系名称避开单据卡片', () => {
  const card = { left: 40, top: 40, right: 260, bottom: 180 }
  const placed = chooseRelationshipLabelPosition([{ x: 150, y: 110 }, { x: 150, y: 200 }], '关联报价', [], [card])
  assert.deepEqual(placed, { x: 150, y: 200 })
})
