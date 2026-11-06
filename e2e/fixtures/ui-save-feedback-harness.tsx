import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useDetailSaveFeedback } from '../../web/src/useDetailSaveFeedback'

function Fixture() {
  const [record, setRecord] = useState('A')
  const [settled, setSettled] = useState(0)
  const pending = useRef<(() => void) | null>(null)
  const feedback = useDetailSaveFeedback(record)
  return <main>
    <p>当前记录：{record}</p>
    <output aria-label="保存结果">{feedback.outcome}</output>
    <output aria-label="完成次数">{settled}</output>
    <button onClick={() => {
      void feedback.track(() => new Promise<boolean>((resolve) => { pending.current = () => resolve(true) }))
        .finally(() => setSettled((count) => count + 1))
    }}>开始保存</button>
    <button onClick={() => setRecord((key) => key === 'A' ? 'B' : 'A')}>切换记录</button>
    <button onClick={() => pending.current?.()}>返回保存成功</button>
  </main>
}

createRoot(document.getElementById('ui-save-root')!).render(<Fixture />)
