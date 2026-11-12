import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'
import { canMutateCommentContent, canPrivatizeComment, type QuoteComment } from './commentModel'

const ssr = register({ namespace: 'historical-labor-note', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { CommentMessage } = await ssr.import('./CommentMessage.tsx', import.meta.url) as typeof import('./CommentMessage')
const { ImagePreviewProvider } = await ssr.import('./ImagePreview.tsx', import.meta.url) as typeof import('./ImagePreview')

const note: QuoteComment = {
  id: 'legacy-labor-quoter-note:local', authorUnionId: null, authorName: '历史资料',
  body: '工费不含厚金电镀费\n等实际电镀出来再添加', commentType: 'quoter_note',
  sourceKey: 'legacy_labor_quoter_note', source: 'labor', createdAt: '', attachments: [], mentions: [],
}

test('historical labor note appears within current quoter note card with exact source and unknown time', () => {
  const html = renderToStaticMarkup(createElement(ImagePreviewProvider, { children: createElement(CommentMessage, {
    comment: note, viewerUnionId: 'user', canEdit: true, canPrivatize: false, updating: false,
    onEdit: () => {}, onWithdraw: () => {}, onPrivatize: () => {},
  }) }))
  for (const text of ['历史工费单报价员备注', '报价员备注', '原填写时间未记录', '工费不含厚金电镀费', '等实际电镀出来再添加']) {
    assert.ok(html.includes(text))
  }
  assert.equal(html.includes('<time>'), false)
  assert.equal(html.includes('设为仅自己可见'), false)
})

test('historical projection is immutable even to editable viewers and cannot be made private', () => {
  assert.equal(canMutateCommentContent(note, 'user', true), false)
  assert.equal(canPrivatizeComment(note, 'user', true), false)
})
