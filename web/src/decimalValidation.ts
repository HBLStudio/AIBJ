export function isNonnegativeDecimal(value: string) {
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number.isFinite(Number(value))
}

export const decimalInputError = '请输入非负整数或小数，不支持负号或科学计数法。'
