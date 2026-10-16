import { LoadingStatus } from './LoadingStatus'

export function WorkspaceLoading() {
  return <div className="min-h-[320px] bg-surface p-4 text-sm text-muted">
    <LoadingStatus>正在加载工作台...</LoadingStatus>
    <div aria-hidden="true" className="mt-5 space-y-3 motion-safe:animate-pulse">
      <div className="h-9 w-2/3 max-w-md rounded bg-surface-muted" />
      {[0, 1, 2].map((row) => <div key={row} className="h-10 w-full rounded border border-border bg-surface-muted" />)}
    </div>
  </div>
}
