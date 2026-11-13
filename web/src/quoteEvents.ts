export type QuoteEventStreamStatus = 'connected' | 'reconnecting' | null

type Subscription = {
  url: string
  onUpdate: (event: MessageEvent<string>) => void
  onScopeChange?: () => void
  onStatus?: (status: QuoteEventStreamStatus) => void
  onReconnect?: () => void
  extraEvents?: Record<string, (event: MessageEvent<string>) => void>
}

const streams = new Map<string, ReturnType<typeof createStream>>()

function createStream(url: string) {
  const subscribers = new Set<Subscription>()
  const eventNames = new Set(['quote.updated', 'quote.scope_changed'])
  let closed = false
  let source: EventSource | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let delayMs = 1_000
  let hadLiveConnection = false
  let status: QuoteEventStreamStatus = null

  const updateStatus = (next: QuoteEventStreamStatus) => {
    status = next
    for (const subscriber of subscribers) subscriber.onStatus?.(next)
  }
  const listen = (name: string) => {
    const connection = source
    connection?.addEventListener(name, (event) => {
      if (closed || source !== connection) return
      for (const subscriber of subscribers) {
        if (name === 'quote.updated') subscriber.onUpdate(event as MessageEvent<string>)
        if (name === 'quote.scope_changed') subscriber.onScopeChange?.()
        subscriber.extraEvents?.[name]?.(event as MessageEvent<string>)
      }
    })
  }

  const connect = () => {
    if (closed) return
    reconnectTimer = null
    const connection = new EventSource(url)
    source = connection
    for (const name of eventNames) listen(name)
    connection.addEventListener('open', () => {
      if (closed || source !== connection) return
      const recovered = hadLiveConnection
      hadLiveConnection = true
      delayMs = 1_000
      updateStatus('connected')
      if (recovered) for (const subscriber of subscribers) subscriber.onReconnect?.()
    })
    connection.addEventListener('error', () => {
      if (closed || source !== connection) return
      connection.close()
      source = null
      updateStatus('reconnecting')
      const wait = delayMs
      delayMs = Math.min(delayMs * 2, 30_000)
      reconnectTimer = setTimeout(connect, wait)
    })
  }

  return {
    subscribe(subscriber: Subscription) {
      subscribers.add(subscriber)
      for (const name of Object.keys(subscriber.extraEvents ?? {})) {
        if (eventNames.has(name)) continue
        eventNames.add(name)
        listen(name)
      }
      if (!source && reconnectTimer == null) connect()
      else if (status) subscriber.onStatus?.(status)
      return () => {
        subscribers.delete(subscriber)
        if (subscribers.size || closed) return
        closed = true
        if (reconnectTimer != null) clearTimeout(reconnectTimer)
        source?.close()
        streams.delete(url)
      }
    },
  }
}

export function connectQuoteEventStream(subscription: Subscription) {
  let stream = streams.get(subscription.url)
  if (!stream) {
    stream = createStream(subscription.url)
    streams.set(subscription.url, stream)
  }
  return stream.subscribe(subscription)
}
