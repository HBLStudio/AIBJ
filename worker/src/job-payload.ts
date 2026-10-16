import { z } from 'zod'

const jobPayloadSchema = z.record(z.string(), z.unknown())

export function parseJobPayload(jobType: string, payload: unknown) {
  const parsed = jobPayloadSchema.safeParse(payload)
  if (!parsed.success) throw new Error(`job_payload_invalid:${jobType}`)
  return parsed.data
}

export function requiredPayloadString(payload: Record<string, unknown>, key: string, errorCode: string) {
  const value = payload[key]
  if (typeof value !== 'string' || !value.trim()) throw new Error(errorCode)
  return value
}

export function optionalPayloadString(payload: Record<string, unknown>, key: string) {
  const value = payload[key]
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${key}_invalid`)
  return value
}

export function readPayloadString(payload: unknown, key: string) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === 'string' && value ? value : undefined
}
