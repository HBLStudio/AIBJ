import { z } from 'zod'
import { exclusiveOrderType } from '../../shared/production-order-workflow.js'
import { productionPayloadBoolean } from '../../shared/production-payload-values.js'

export const productionInlineAssignmentSchema = z.object({
  inline: z.literal(true),
  orderType: z.enum(['样品', '大货']).optional(),
  orderQuantity: z.number().finite().nonnegative().optional(),
  urgency: z.enum(['紧急', '正常交期']).optional(),
  needsCadConfirmation: z.boolean().optional(),
  needsProductImages: z.boolean().optional(),
  needsMold: z.boolean().optional(),
}).strict().refine((input) => Object.keys(input).length > 1)

export function inlineAssignmentPayload(previous: Record<string, unknown>, input: z.infer<typeof productionInlineAssignmentSchema>, currentOrderType: string | null) {
  const payload = { ...previous }
  const { orderType } = input
  for (const key of ['orderQuantity', 'urgency', 'needsCadConfirmation', 'needsProductImages', 'needsMold'] as const) {
    if (input[key] !== undefined) payload[key] = input[key]
  }
  if (orderType) payload.orderType = [orderType]
  const effectiveType = orderType ?? currentOrderType ?? exclusiveOrderType(previous.orderType)
  if (effectiveType === '样品') {
    if (input.needsMold === true) throw Object.assign(new Error('production_order_action_invalid'), { statusCode: 400 })
    payload.needsMold = false
  }
  if (productionPayloadBoolean(payload, 'workflowChoicesDeferred') === true && productionPayloadBoolean(payload, 'needsCadConfirmation') !== undefined && productionPayloadBoolean(payload, 'needsProductImages') !== undefined && (effectiveType === '样品' || effectiveType === '大货' && productionPayloadBoolean(payload, 'needsMold') !== undefined)) delete payload.workflowChoicesDeferred
  return payload
}
