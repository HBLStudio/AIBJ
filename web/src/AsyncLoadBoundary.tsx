import { Component, type ReactNode } from 'react'

type AsyncLoadBoundaryProps = {
  children: ReactNode
  title?: string
  description?: string
}

type AsyncLoadBoundaryState = {
  hasError: boolean
}

export class AsyncLoadBoundary extends Component<AsyncLoadBoundaryProps, AsyncLoadBoundaryState> {
  state: AsyncLoadBoundaryState = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div role="alert" className="grid min-h-[320px] place-items-center rounded-lg border border-danger-border bg-danger-surface px-6 py-10 text-center">
        <div>
          <h2 className="text-base font-semibold text-danger">{this.props.title ?? '页面加载失败'}</h2>
          {this.props.description ? <p className="mt-2 text-sm text-[#8a5b4d]">{this.props.description}</p> : null}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 inline-flex h-9 items-center rounded-md bg-danger px-4 text-sm font-semibold text-white hover:bg-[#8e3828]"
          >
            重新加载
          </button>
        </div>
      </div>
    )
  }
}
