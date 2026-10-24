import { SALE_CURRENCIES } from './currencies.js'

export const EXCHANGE_RATE_CATEGORY = '汇率维护'
export const EXCHANGE_RATE_MONTH_FIELD = '月份'
export const EXCHANGE_RATE_CURRENCIES = SALE_CURRENCIES.filter((currency) => currency !== 'CNY')
export const EXCHANGE_RATE_FIELDS = EXCHANGE_RATE_CURRENCIES.map((currency) => `${currency}汇率`)
export const EXCHANGE_RATE_COLUMNS = [EXCHANGE_RATE_MONTH_FIELD, ...EXCHANGE_RATE_FIELDS]
