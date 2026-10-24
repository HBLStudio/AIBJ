export const SALE_CURRENCIES = ['USD', 'CNY', 'EUR', 'AUD', 'GBP', 'JPY'] as const
export type SaleCurrency = (typeof SALE_CURRENCIES)[number]
export const DEFAULT_SALE_CURRENCY: SaleCurrency = 'USD'

export function isSaleCurrency(value: unknown): value is SaleCurrency {
  return typeof value === 'string' && (SALE_CURRENCIES as readonly string[]).includes(value)
}

export function normalizeSaleCurrency(value: unknown, fallback: SaleCurrency = DEFAULT_SALE_CURRENCY): SaleCurrency {
  return isSaleCurrency(value) ? value : fallback
}

export function currencySymbol(currency: SaleCurrency) {
  return ({ USD: '$', CNY: '¥', EUR: '€', AUD: 'A$', GBP: '£', JPY: '¥' } as const)[currency]
}

export function convertSalePriceToRmb(amount: number, rateToRmb: number) {
  return Math.round(amount * rateToRmb * 100) / 100
}
