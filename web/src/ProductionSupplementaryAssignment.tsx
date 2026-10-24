import { useState } from 'react'
import { ProductionConfirmOrderDialog } from './ProductionConfirmOrderDialog'
import { UiButton } from './UiButton'

export function ProductionSupplementaryAssignment({ busy, error, onAssign }: {
  busy: boolean
  error?: string | null
  onAssign: (handlerId: string) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  return <>
    <UiButton disabled={busy} onClick={() => setOpen(true)}>指派跟单员</UiButton>
    {open && <ProductionConfirmOrderDialog count={1} busy={busy} actionError={error} assignmentOnly
      onCancel={() => setOpen(false)}
      onConfirm={async ({ handlerId }) => { if (await onAssign(handlerId)) setOpen(false) }} />}
  </>
}
