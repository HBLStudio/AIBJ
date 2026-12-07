import { documentRelationshipLabels, type DocumentRef, type DocumentRelationship, type DocumentRelationshipGraph, type DocumentNode } from '../../shared/document-relationships'

export const relationshipCard = { width: 212, height: 128 }
const columnStep = 368
const rowStep = 164
const padding = 40
const labelHeight = 24
const labelGap = 6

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

export type DocumentRelationKey = DocumentRelationship['relations'][number]

export type RelationshipLabelRect = { left: number; top: number; right: number; bottom: number }

type Rect = RelationshipLabelRect
type LabelBounds = { left: number; top: number; right: number; bottom: number }

const overlaps = (left: Rect, right: Rect) => left.left < right.right + labelGap && left.right + labelGap > right.left
  && left.top < right.bottom + labelGap && left.bottom + labelGap > right.top

function labelWidth(text: string) {
  let width = 0
  for (const character of text) width += character.charCodeAt(0) > 0x2e80 ? 13 : 7.5
  return Math.min(152, Math.max(44, Math.ceil(width) + 16))
}

function labelRect(x: number, y: number, text: string): Rect {
  const width = labelWidth(text)
  return { left: x - width / 2, top: y - labelHeight / 2, right: x + width / 2, bottom: y + labelHeight / 2 }
}

function clampLabelPosition(candidate: { x: number; y: number }, text: string, bounds?: LabelBounds) {
  if (!bounds) return candidate
  const width = labelWidth(text)
  return {
    x: Math.min(bounds.right - width / 2, Math.max(bounds.left + width / 2, candidate.x)),
    y: Math.min(bounds.bottom - labelHeight / 2, Math.max(bounds.top + labelHeight / 2, candidate.y)),
  }
}

export function chooseRelationshipLabelPosition(
  candidates: Array<{ x: number; y: number }>,
  text: string,
  occupied: Rect[],
  cardRects: Rect[],
  bounds?: LabelBounds,
) {
  const positions = candidates.map((candidate) => clampLabelPosition(candidate, text, bounds))
  const rects = positions.map(({ x, y }) => labelRect(x, y, text))
  const obstacles = [...occupied, ...cardRects]
  const free = rects.findIndex((rect) => !obstacles.some((obstacle) => overlaps(rect, obstacle)))
  if (free >= 0) {
    occupied.push(rects[free]!)
    return positions[free]!
  }
  let best = 0
  let bestOverlap = Number.POSITIVE_INFINITY
  for (const [index, rect] of rects.entries()) {
    const overlap = obstacles.reduce((total, obstacle) => {
      const width = Math.max(0, Math.min(rect.right, obstacle.right) - Math.max(rect.left, obstacle.left))
      const height = Math.max(0, Math.min(rect.bottom, obstacle.bottom) - Math.max(rect.top, obstacle.top))
      return total + width * height
    }, 0)
    if (overlap < bestOverlap) { best = index; bestOverlap = overlap }
  }
  occupied.push(rects[best]!)
  return positions[best]!
}

export function filterDocumentRelationshipGraph(
  graph: DocumentRelationshipGraph,
  hidden: ReadonlySet<DocumentRelationKey>,
  anchor: DocumentNode,
): DocumentRelationshipGraph {
  if (!hidden.size) return graph
  const edges = graph.edges.flatMap((edge) => {
    const relations = edge.relations.filter((relation) => !hidden.has(relation))
    return relations.length ? [{ ...edge, relations }] : []
  })
  const neighbors = new Map<string, string[]>()
  for (const edge of edges) {
    const from = documentKey(edge.from)
    const to = documentKey(edge.to)
    neighbors.set(from, [...(neighbors.get(from) ?? []), to])
    neighbors.set(to, [...(neighbors.get(to) ?? []), from])
  }
  const anchorKey = documentKey(anchor)
  const visible = new Set([anchorKey])
  const queue = [anchorKey]
  for (const key of queue) {
    for (const next of neighbors.get(key) ?? []) {
      if (visible.has(next)) continue
      visible.add(next)
      queue.push(next)
    }
  }
  return { ...graph, nodes: graph.nodes.filter((node) => visible.has(documentKey(node))), edges }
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
  const width = 2 * padding + relationshipCard.width + (lastLevel - firstLevel) * columnStep
  const baseHeight = 2 * padding + relationshipCard.height + (rows - 1) * rowStep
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
  const occupiedLabels: Rect[] = []
  const cardRects = [...cards.values()].map((card) => ({
    left: card.x - 4, top: card.y - 4, right: card.x + relationshipCard.width + 4, bottom: card.y + relationshipCard.height + 4,
  }))
  let outsideTracks = 0
  const routed = routedEdges.map((edge) => {
    const source = cards.get(edge.from)!
    const target = cards.get(edge.to)!
    const startX = source.x + relationshipCard.width
    const startY = source.y + relationshipCard.height / 2
    const endX = target.x
    const endY = target.y + relationshipCard.height / 2
    const labelX = (startX + endX) / 2
    const text = edge.relations.map((relation) => documentRelationshipLabels[relation]).join('、')
    if (target.level === source.level + 1) {
      const bendStart = startX + 28
      const bendEnd = endX - 28
      return {
        ...edge, text, labelX, labelY: (startY + endY) / 2,
        path: `M ${startX} ${startY} H ${bendStart} C ${labelX} ${startY}, ${labelX} ${endY}, ${bendEnd} ${endY} H ${endX}`,
        outside: false,
      }
    }
    const trackY = baseHeight + outsideTracks * 32
    const departure = startX + 14 + (outsideTracks % 5) * 5
    const arrival = endX - 14 - (outsideTracks % 5) * 5
    const sign = arrival > departure ? 1 : -1
    outsideTracks += 1
    const trackLabelX = (departure + arrival) / 2
    return {
      ...edge, text, labelX: trackLabelX, labelY: trackY - 12,
      path: `M ${startX} ${startY} H ${departure - 6} Q ${departure} ${startY}, ${departure} ${startY + 6} V ${trackY - 8} Q ${departure} ${trackY}, ${departure + sign * 8} ${trackY} H ${arrival - sign * 8} Q ${arrival} ${trackY}, ${arrival} ${trackY - 8} V ${endY + 6} Q ${arrival} ${endY}, ${arrival + 6} ${endY} H ${endX}`,
      outside: true,
    }
  })
  const height = baseHeight + outsideTracks * 32
  const paths = routed.map((edge) => {
    const candidates = [{ x: edge.labelX, y: edge.labelY }]
    const verticalOffsets = [-28, 28, -56, 56, -84, 84, -112, 112]
    for (const offset of verticalOffsets) candidates.push({ x: edge.labelX, y: edge.labelY + offset })
    for (const shiftX of [-44, 44, -88, 88]) {
      for (const offset of [0, ...verticalOffsets.slice(0, 5)]) candidates.push({ x: edge.labelX + shiftX, y: edge.labelY + offset })
    }
    const bounds = edge.outside
      ? { left: 4, right: width, top: baseHeight, bottom: height }
      : { left: 4, right: width, top: 4, bottom: baseHeight }
    const label = chooseRelationshipLabelPosition(candidates, edge.text, occupiedLabels, cardRects, bounds)
    return { ...edge, labelX: label.x, labelY: label.y }
  })
  return {
    cards: [...cards.values()].sort((left, right) => left.level - right.level || left.y - right.y),
    edges: paths,
    width,
    height,
  }
}
