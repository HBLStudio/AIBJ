export type LogContext = Record<string, unknown>

function serializeError(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
      ...('code' in error ? { code: (error as Error & { code?: unknown }).code } : {}),
    }
  }
  return error
}

function write(level: string, scope: string, message: string, context: LogContext) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    scope,
    message,
    ...context,
  }
  process.stdout.write(`${JSON.stringify(entry)}\n`)
}

export function createLogger(scope: string, baseContext: LogContext = {}) {
  const withBase = (context?: LogContext) => ({ ...baseContext, ...(context ?? {}) })
  return {
    debug: (message: string, context?: LogContext) => write('debug', scope, message, withBase(context)),
    info: (message: string, context?: LogContext) => write('info', scope, message, withBase(context)),
    warn: (message: string, context?: LogContext) => write('warn', scope, message, withBase(context)),
    error: (message: string, error?: unknown, context?: LogContext) => write('error', scope, message, {
      ...withBase(context),
      ...(error === undefined ? {} : { error: serializeError(error) }),
    }),
  }
}
