type ChoiceValue = string | boolean

export function ChoiceGroup<T extends ChoiceValue>({ ariaLabel, value, options, onChange }: { ariaLabel: string; value: T | null; options: readonly { label: string; value: T }[]; onChange: (value: T) => void }) {
  return <div role="radiogroup" aria-label={ariaLabel} className="mt-2 grid grid-cols-2 gap-1 rounded-lg border border-[#cbdad5] bg-[#f6faf8] p-1">
    {options.map((option) => {
      const selected = value === option.value
      return <button type="button" key={option.label} role="radio" aria-checked={selected} onClick={() => onChange(option.value)} className={`h-9 rounded-md border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]/25 ${selected ? 'border-[#087f68] bg-[#eef8f5] text-[#087f68] shadow-sm' : 'border-transparent text-[#52645c] hover:border-[#d8e8e1] hover:bg-white hover:text-[#087f68]'}`}>{option.label}</button>
    })}
  </div>
}
