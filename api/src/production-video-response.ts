import type { FastifyReply, FastifyRequest } from 'fastify'

function videoRange(value: string | undefined, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value?.trim() ?? '')
  // Unsupported/malformed/multipart ranges are ignored, retaining full download.
  if (!match || (!match[1] && !match[2])) return null
  const first = match[1] ? BigInt(match[1]) : null
  const last = match[2] ? BigInt(match[2]) : null
  const length = BigInt(size)
  if (size === 0 || (first === null && last === 0n) || (first !== null && (first >= length || (last !== null && last < first)))) return 'unsatisfiable'
  if (first === null) {
    const suffixLength = last! > length ? length : last!
    return { start: size - Number(suffixLength), end: size - 1 }
  }
  return { start: Number(first), end: last === null || last >= length ? size - 1 : Number(last) }
}

/** Called only for a recognized video after attachment authorization. */
export function sendProductionVideo(request: FastifyRequest, reply: FastifyReply, buffer: Buffer, contentType: string, cacheControl: string) {
  reply.header('cache-control', cacheControl).header('accept-ranges', 'bytes').type(contentType)
  // We do not publish a video validator; never accept an unverified If-Range.
  const range = request.method === 'GET' && request.headers['if-range'] === undefined
    ? videoRange(request.headers.range, buffer.length) : null
  if (range === 'unsatisfiable') {
    return reply.code(416).header('content-range', `bytes */${buffer.length}`).send(Buffer.alloc(0))
  }
  if (range) {
    return reply.code(206).header('content-range', `bytes ${range.start}-${range.end}/${buffer.length}`)
      .send(buffer.subarray(range.start, range.end + 1))
  }
  return reply.send(buffer)
}
