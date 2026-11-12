// Split only our structured workflow copy. User comments retain their literal content.
export function productionNotificationPresentation(type: string, body: string) {
  if (!type.startsWith('production.') || type === 'production.comment') return { body }
  const nextAt = body.indexOf('\n下一步：')
  if (nextAt < 0) return { body }
  const summary = body.slice(0, nextAt)
  const rest = body.slice(nextAt + '\n下一步：'.length)
  const reasonAt = rest.indexOf('\n原因：')
  return {
    body: summary,
    sections: [
      { label: '需要你处理', value: reasonAt < 0 ? rest : rest.slice(0, reasonAt) },
      ...(reasonAt < 0 ? [] : [{ label: '原因', value: rest.slice(reasonAt + '\n原因：'.length) }]),
    ],
  }
}
