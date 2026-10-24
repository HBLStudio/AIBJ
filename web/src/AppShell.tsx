import type { ReactNode } from 'react'

export const PAGE_SHELL_X = 'w-full px-4 lg:px-6'

type AppShellProps = {
  fillViewport: boolean
  detailPage?: boolean
  header: ReactNode
  children: ReactNode
}

export function AppShell({ fillViewport, detailPage = false, header, children }: AppShellProps) {
  return (
    <div data-detail-page={detailPage ? '' : undefined} className={`${fillViewport ? 'h-screen overflow-hidden' : 'min-h-screen'} bg-canvas text-ink-strong`}>
      <a href="#workspace-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[150] focus:rounded-control focus:bg-brand focus:px-4 focus:py-2 focus:text-white">跳到主内容</a>
      <main className={fillViewport ? 'flex h-full flex-col overflow-hidden' : undefined}>
        {header}
        <section id="workspace-content" tabIndex={-1} data-app-page-shell className={fillViewport
          ? `flex min-h-0 flex-1 flex-col overflow-hidden ${PAGE_SHELL_X} py-3`
          : `${PAGE_SHELL_X} py-7`}>
          {children}
        </section>
      </main>
    </div>
  )
}
