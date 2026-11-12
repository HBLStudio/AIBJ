export const productionDesignSyncedFields = new Set(['followerSku', 'followerRequirements', 'finalConfirmationImages'])

export function productionDesignSyncActive(payload: Record<string, unknown>, salesperson: string | null | undefined, handler: string | null | undefined) {
  return payload.designSourceSync === true && Boolean(salesperson && salesperson === handler)
}
