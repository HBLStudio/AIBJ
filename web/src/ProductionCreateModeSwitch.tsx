import { Layers } from 'lucide-react'
import { UiButton } from './UiButton'

export function ProductionCreateModeSwitch({ bulk, onSwitch, disabled }: { bulk: boolean; onSwitch: () => void; disabled: boolean }) {
  return <UiButton icon={Layers} aria-pressed={bulk} variant={bulk ? 'primary' : 'secondary'} disabled={disabled} onClick={onSwitch}>批量</UiButton>
}
