import type { DocumentDirection, DocumentNode, DocumentRef, DocumentRelationship } from '../../shared/document-relationships'

export const relationshipDirections = ['upstream', 'downstream'] as const
export const relationshipCard = { width: 176, height: 104 }
const columnStep = 332
const rowStep = 142
const padding = 40

export const documentKey = (node: DocumentRef) => `${node.kind}/${node.id}`
export const branchKey = (node: DocumentRef, direction: DocumentDirection) => `${documentKey(node)}/${direction}`

export type RelationshipBranch = {
  open: boolean
  status: 'loading' | 'ready' | 'error'
  page: number
  items: DocumentRelationship[]
  hasMore: boolean
}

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

function collectGraph(root: DocumentNode, branches: ReadonlyMap<string, RelationshipBranch>) {
  const rootKey = documentKey(root)
  const cards = new Map<string, RelationshipCard>([[rootKey, { node: root, level: 0, x: 0, y: 0 }]])
  const edges = new Map<string, RelationshipEdge>()
  const visited = new Set<string>()
  const queue = relationshipDirections.map((direction) => ({ node: root, direction, depth: 0 }))
  for (let index = 0; index < queue.length; index += 1) {
    const { node, direction, depth } = queue[index]
    const key = branchKey(node, direction)
    const branch = branches.get(key)
    if (visited.has(key) || !branch?.open) continue
    visited.add(key)
    for (const item of branch.items) {
      const currentKey = documentKey(node)
      const neighborKey = documentKey(item.node)
      if (currentKey === neighborKey) continue
      const [from, to] = direction === 'upstream' ? [neighborKey, currentKey] : [currentKey, neighborKey]
      const edgeKey = `${from}>${to}`
      const previous = edges.get(edgeKey)
      edges.set(edgeKey, { key: edgeKey, from, to, relations: [...new Set([...(previous?.relations ?? []), ...item.relations])] })
      if (neighborKey === rootKey) continue
      if (!cards.has(neighborKey)) cards.set(neighborKey, { node: item.node, level: (depth + 1) * (direction === 'upstream' ? -1 : 1), x: 0, y: 0 })
      queue.push({ node: item.node, direction, depth: depth + 1 })
    }
  }
  return { cards, edges }
}

export function layoutDocumentRelationships(root: DocumentNode, branches: ReadonlyMap<string, RelationshipBranch>) {
  const { cards, edges } = collectGraph(root, branches)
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
  const routedEdges = [...edges.values()].sort((left, right) => {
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
