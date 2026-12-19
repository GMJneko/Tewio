/** 在渲染层的字符串字面量中检查 §4 约定的语义样式。 */
const forbidden = [
  [/(^|\s)[a-z:-]*\[#[0-9a-fA-F]{3,8}\]/, '禁止硬编码色值，使用语义 Token（§4.2）'],
  [/(^|\s)text-(?:\[[0-9.]+px\]|(?:xs|sm|base|lg|xl)(?=\s|$))/, '使用语义字号（§4.1）'],
  [
    /(^|\s)(?:[a-z0-9-]+:)*rounded(?:-\[|(?:-(?:xs|sm|md|lg|xl|2xl|3xl|4xl))?(?=\s|$))/,
    '使用语义圆角（§4.3）'
  ]
]

export default {
  meta: { name: 'tewio' },
  rules: {
    'style-tokens': {
      create(context) {
        return {
          Literal(node) {
            if (typeof node.value !== 'string') return
            for (const [pattern, message] of forbidden) {
              if (pattern.test(node.value)) context.report({ node, message })
            }
          }
        }
      }
    }
  }
}
