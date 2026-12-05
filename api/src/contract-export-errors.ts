export class ContractExportError extends Error {
  readonly status: number

  constructor(code: string, status: number, options?: ErrorOptions) {
    super(code, options)
    this.name = 'ContractExportError'
    this.status = status
  }
}

