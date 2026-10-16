type QueryClient = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ id: string }>; rowCount?: number | null }>
}

/** Leftover Worker jobs of type feishu.labor.comment.archive complete locally and do not write Feishu. */
export async function enqueueLaborCommentArchive(
  _client: QueryClient,
  _laborId: string,
  _commentId: string,
  _feishuRecordId: string | null,
  _revision?: string,
) {
  return false
}
