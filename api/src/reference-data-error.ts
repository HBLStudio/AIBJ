export class ReferenceDataError extends Error {
  constructor(readonly code: string, readonly statusCode: number) {
    super(code)
  }
}
