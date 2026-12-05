import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, X } from 'lucide-react'
import { BUSINESS_WORKSPACES, normalizePersonnelWorkspaceScopes, type BusinessWorkspaceId, type PersonnelWorkspaceScopes } from '../../shared/workspace-scopes'
import { UiButton, uiButtonClass } from './UiButton'
import { useIdentityPanelFocus } from './useIdentityPanelFocus'

export function PersonnelWorkspaceScopeDialog({ name, roles, value, onApply, onClose }: {
  name: string
  roles: string[]
  value: PersonnelWorkspaceScopes
  onApply: (value: PersonnelWorkspaceScopes) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(() => normalizePersonnelWorkspaceScopes(value))
  const panelRef = useRef<HTMLElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  useIdentityPanelFocus(true, panelRef, cancelRef, onClose)
  const hasReader = roles.includes('workspace_reader')
  const hasEditor = roles.includes('workspace_editor')
  const toggle = (kind: 'read' | 'edit', id: BusinessWorkspaceId, checked: boolean) => {
    setDraft((current) => {
      const next = { ...current, [kind]: checked ? [...current[kind], id] : current[kind].filter((item) => item !== id) }
      return normalizePersonnelWorkspaceScopes(next)
    })
  }
  return createPortal(<div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4"
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="personnel-scopes-title"
      className="ui-dialog flex max-h-[calc(100dvh-32px)] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white text-sm text-[#40525b] shadow-xl">
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-[#edf1f2] px-5 py-4">
        <div className="min-w-0">
          <h2 id="personnel-scopes-title" className="break-words text-base font-semibold text-[#2a3c45]">{name}的工作台范围</h2>
          <p className="mt-1 leading-6 text-[#607078]">每项独立配置，可编辑包含阅读全部记录。</p>
        </div>
        <button type="button" aria-label="关闭工作台范围" onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded-md hover:bg-[#f3f6f5]"><X size={18} /></button>
      </header>
      <div className="min-h-0 overflow-y-auto px-5 py-4">
        {(!hasReader || !hasEditor) && <p className="mb-3 leading-6 text-[#607078]">请在人员角色中勾选「工作台只读」或「工作台编辑」，再配置对应范围。原岗位权限继续保留。</p>}
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-[#dce5e6] text-[#607078]">
            <th className="py-3 font-medium">工作台</th><th className="px-2 py-3 text-center font-medium">阅读</th><th className="px-2 py-3 text-center font-medium">可编辑</th>
          </tr></thead>
          <tbody>{BUSINESS_WORKSPACES.map((workspace) => {
            const editing = hasEditor && draft.edit.includes(workspace.id)
            return <tr key={workspace.id} className="border-b border-[#edf1f2]">
              <th scope="row" className="py-4 font-medium">{workspace.name}</th>
              <td className="p-2 text-center"><input type="checkbox" aria-label={`${workspace.name}阅读`}
                checked={editing || (hasReader && draft.read.includes(workspace.id))}
                disabled={!hasReader || editing} onChange={(event) => toggle('read', workspace.id, event.target.checked)}
                className="size-4 accent-[#087f68] disabled:cursor-not-allowed" /></td>
              <td className="p-2 text-center"><input type="checkbox" aria-label={`${workspace.name}可编辑`}
                checked={editing} disabled={!hasEditor} onChange={(event) => toggle('edit', workspace.id, event.target.checked)}
                className="size-4 accent-[#087f68] disabled:cursor-not-allowed" /></td>
            </tr>
          })}</tbody>
        </table>
        <p className="mt-4 flex items-start gap-2 leading-6 text-[#607078]"><Check size={16} className="mt-1 shrink-0 text-[#087f68]" />可编辑允许跨归属、跨阶段修改已有可维护资料。提交、审核、退回、作废和合同下发仍按原岗位权限办理。</p>
        <p className="mt-2 leading-6 text-[#607078]">未勾选不新增范围授权；系统计算及来源同步字段仍由原业务资料维护。</p>
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-[#edf1f2] bg-[#f8fafb] px-5 py-3">
        <button ref={cancelRef} type="button" className={uiButtonClass('secondary')} onClick={onClose}>取消</button>
        <UiButton type="button" variant="primary" onClick={() => {
          onApply(normalizePersonnelWorkspaceScopes({
            read: hasReader ? draft.read : [],
            edit: hasEditor ? draft.edit : [],
          }))
        }}>暂存配置</UiButton>
      </footer>
    </section>
  </div>, document.body)
}
