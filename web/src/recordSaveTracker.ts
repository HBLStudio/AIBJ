export type RecordSaveState = { recordIds: ReadonlySet<string>; bulkCount: number }

export function createRecordSaveTracker(onChange: (state: RecordSaveState) => void) {
  const pending = new Set<string>()
  let bulkCount = 0
  const publish = () => onChange({ recordIds: new Set(pending), bulkCount })
  return {
    begin(ids: string[], bulk = false) {
      const unique = new Set(ids)
      if ([...unique].some((id) => pending.has(id))) throw new Error('reference_save_in_progress')
      for (const id of unique) pending.add(id)
      if (bulk) bulkCount++
      publish()
      let released = false
      return () => {
        if (released) return
        released = true
        for (const id of unique) pending.delete(id)
        if (bulk) bulkCount--
        publish()
      }
    },
  }
}
