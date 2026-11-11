import type { WpsOriginalImagesAccess } from './useWpsOriginalImages'
import { WPS_HELPER_DOWNLOAD, WPS_HELPER_URL } from './productionWpsOriginalImages'

export function ProductionWpsImageAccess({ state, owner }: { state: WpsOriginalImagesAccess; owner?: string }) {
  if (!state.needed && !state.authorized) return null
  return <div data-production-paste-preview={owner} className="mt-2 rounded-control border border-border bg-surface px-3 py-2 text-sm text-text" aria-label="WPS原图助手">
    <div className="flex flex-wrap items-center gap-3">
      <strong>WPS原图粘贴</strong>
      <button type="button" disabled={state.authorizing} className="rounded-control border border-border px-3 py-1 text-primary" onClick={() => void state.authorize()}>{state.authorizing ? '等待本机授权…' : state.authorized ? '重新授权' : '启用WPS原图'}</button>
      {state.authorized && <button type="button" className="underline" onClick={() => void state.revoke()}>撤销授权</button>}
      <a href={WPS_HELPER_DOWNLOAD} download className="underline">下载Windows图片助手</a>
      <a href={WPS_HELPER_URL} target="_blank" rel="noreferrer" className="underline">查看或退出助手</a>
    </div>
    <p className="mt-1 text-xs leading-5 text-muted">首次使用：下载并解压，双击「安装图片助手.cmd」，启动后点「启用WPS原图」并授权。浏览器询问本机网络权限时请选择允许。然后重新复制WPS单元格并粘贴；不读取Excel工作簿，原图保留原始清晰度。</p>
    {state.message && <p role="status" className="mt-1 text-xs leading-5">{state.message}</p>}
  </div>
}
