export async function readBoundedProductionAttachment(stream: AsyncIterable<Uint8Array>, maximumBytes: number): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of stream) {
    bytes += chunk.byteLength
    if (bytes > maximumBytes) throw new Error('production_order_attachments_too_large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
