import { isNonnegativeDecimal } from './decimalValidation'

type DecimalInputProps = {
  label?: string
  title?: string
  placeholder?: string
  value: string
  invalid: boolean
  className: string
  onChange: (value: string) => void
}

export function DecimalInput({ label, title, placeholder, value, invalid, className, onChange }: DecimalInputProps) {
  const decimal = isNonnegativeDecimal(value.trim())
  return <input
    type="text" inputMode="decimal" role="spinbutton" aria-label={label} aria-invalid={invalid}
    aria-valuemin={0} aria-valuenow={decimal ? Number(value) : undefined}
    title={title} placeholder={placeholder} value={value}
    className={`${className} aria-invalid:border-danger`}
    onChange={event => onChange(event.target.value)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
      if (value && !decimal) return
      event.preventDefault()
      const [integer, fraction] = value.trim().split('.')
      const next = Number(integer) + (event.key === 'ArrowUp' ? 1 : -1)
      if (Number.isSafeInteger(next)) onChange(next < 0 ? '0' : `${next}${fraction ? `.${fraction}` : ''}`)
    }}
  />
}
