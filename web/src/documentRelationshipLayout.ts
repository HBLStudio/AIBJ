import type { DocumentRef, DocumentRelationship, DocumentRelationshipGraph, DocumentNode } from '../../shared/document-relationships'

export const relationshipCard = { width: 176, height: 104 }
const columnStep = 332
const rowStep = 142
const padding = 40

export const documentKey = (node: DocumentRef) => `${node.kind}/${node.id}`

export type RelationshipCard = {
  node: DocumentNode
  level: number
  x: number
  y: number
}

type RelationshipEdge = {
  key: string
  from: string
  to: string
  relations: DocumentRelationship['relations']
}

export function layoutDocumentRelationships(graph: DocumentRelationshipGraph, center: DocumentNode) {
  const incoming = new Map<string, string[]>()
  const outgoing = new Map<string, string[]>()
  const edges: RelationshipEdge[] = graph.edges.map((edge) => {
    const from = documentKey(edge.from)
    const to = documentKey(edge.to)
    const predecessors = incoming.get(to) ?? []
    const successors = outgoing.get(from) ?? []
    predecessors.push(from)
    successors.push(to)
    incoming.set(to, predecessors)
    outgoing.set(from, successors)
    return { key: `${from}>${to}`, from, to, relations: edge.relations }
  })
  const centerKey = documentKey(center)
  const levelsByNode = new Map([[centerKey, 0]])
  function place(neighbors: ReadonlyMap<string, string[]>, step: number) {
    const visited = new Set([centerKey])
    const queue = [{ key: centerKey, level: 0 }]
    for (const { key, level } of queue) {
      for (const next of neighbors.get(key) ?? []) {
        if (visited.has(next)) continue
        visited.add(next)
        if (!levelsByNode.has(next)) levelsByNode.set(next, level + step)
        queue.push({ key: next, level: level + step })
      }
    }
  }
  place(outgoing, 1)
  place(incoming, -1)
  const remaining = [...levelsByNode.keys()]
  for (const key of remaining) {
    for (const [neighbors, step] of [[outgoing, 1], [incoming, -1]] as const) {
      for (const next of neighbors.get(key) ?? []) {
        if (levelsByNode.has(next)) continue
        let level = levelsByNode.get(key)! + step
        if (level === 0) level += step
        levelsByNode.set(next, level)
        remaining.push(next)
      }
    }
  }
  const cards = new Map<string, RelationshipCard>()
  for (const node of graph.nodes) {
    const key = documentKey(node)
    const level = levelsByNode.get(key)
    if (level !== undefined) cards.set(key, { node, level, x: 0, y: 0 })
  }
  const columns = new Map<number, RelationshipCard[]>()
  for (const card of cards.values()) {
    const column = columns.get(card.level) ?? []
    column.push(card)
    columns.set(card.level, column)
  }
  const levels = [...columns.keys()]
  const firstLevel = Math.min(...levels)
  const lastLevel = Math.max(...levels)
  const rows = Math.max(...Array.from(columns.values(), (column) => column.length))
  const height = 2 * padding + relationshipCard.height + (rows - 1) * rowStep
  for (const [level, column] of columns) {
    for (const [index, card] of column.entries()) {
      card.x = padding + (level - firstLevel) * columnStep
      card.y = padding + (rows - column.length) * rowStep / 2 + index * rowStep
    }
  }
  const routedEdges = edges.sort((left, right) => {
    const leftSpan = Math.abs(cards.get(left.from)!.level - cards.get(left.to)!.level)
    const rightSpan = Math.abs(cards.get(right.from)!.level - cards.get(right.to)!.level)
    return leftSpan - rightSpan
  })
  const usedLabelPositions = new Set<string>()
  let outsideTracks = 0
  const paths = routedEdges.map((edge) => {
    const source = cards.get(edge.from)!
    const target = cards.get(edge.to)!
    const startX = source.x + relationshipCard.width
    const startY = source.y + relationshipCard.height / 2
    const endX = target.x
    const endY = target.y + relationshipCard.height / 2
    const labelX = (startX + endX) / 2
    if (target.level === source.level + 1) {
      let labelY = (Math.abs(source.level) > Math.abs(target.level) ? startY : endY) - 16
      if (usedLabelPositions.has(`${labelX}/${labelY}`)) {
        labelY = (labelY + 16 === startY ? endY : startY) - 16
        while (usedLabelPositions.has(`${labelX}/${labelY}`)) labelY += 24
      }
      usedLabelPositions.add(`${labelX}/${labelY}`)
      const bendStart = startX + 28
      const bendEnd = endX - 28
      return { ...edge, labelX, labelY, path: `M ${startX} ${startY} H ${bendStart} C ${labelX} ${startY}, ${labelX} ${endY}, ${bendEnd} ${endY} H ${endX}`, outside: false }
    }
    const trackY = height + outsideTracks * 32
    const departure = startX + 14 + (outsideTracks % 5) * 5
    const arrival = endX - 14 - (outsideTracks % 5) * 5
    const sign = arrival > departure ? 1 : -1
    outsideTracks += 1
    return { ...edge, labelX: (departure + arrival) / 2, labelY: trackY - 12,
      path: `M ${startX} ${startY} H ${departure - 6} Q ${departure} ${startY}, ${departure} ${startY + 6} V ${trackY - 8} Q ${departure} ${trackY}, ${departure + sign * 8} ${trackY} H ${arrival - sign * 8} Q ${arrival} ${trackY}, ${arrival} ${trackY - 8} V ${endY + 6} Q ${arrival} ${endY}, ${arrival + 6} ${endY} H ${endX}`,
      outside: true,
    }
  })
  return {
    cards: [...cards.values()].sort((left, right) => left.level - right.level || left.y - right.y),
    edges: paths,
    width: 2 * padding + relationshipCard.width + (lastLevel - firstLevel) * columnStep,
    height: height + outsideTracks * 32,
  }
}
