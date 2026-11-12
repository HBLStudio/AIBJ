export class ContractExportError extends Error {
  readonly status: number

  constructor(code: string, status: number) {
    super(code)
    this.name = 'ContractExportError'
    this.status = status
  }
}

