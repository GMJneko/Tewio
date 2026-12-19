import { dirname, relative, resolve, sep } from 'node:path'

const renderer = resolve(import.meta.dirname, 'src/renderer/src')

/** 相对导入只能留在本层和同一 feature 内。跨层静态导入由别名规则检查。 */
function scope(path) {
  const [layer, feature] = relative(renderer, path).split(sep)
  return layer === 'features' ? layer + '/' + feature : layer
}

export default {
  meta: { name: 'desktop' },
  rules: {
    boundaries: {
      create(context) {
        const file = resolve(context.filename)
        const owner = scope(file)
        const bridge = file === resolve(renderer, 'sdk/desktop-bridge.ts')
        function check(node) {
          const source = node.source?.value
          if (typeof source !== 'string' || owner === 'app' || owner === 'main.tsx') return
          if (source.startsWith('.')) {
            if (scope(resolve(dirname(file), source)) !== owner) {
              context.report({
                node,
                message: '相对导入不能跨层或跨 feature，请使用允许的公开入口'
              })
            }
          } else if (source.startsWith('@renderer/') && source.split('/').includes('..')) {
            context.report({ node, message: '渲染层别名不能包含上级目录' })
          }
        }
        return {
          ImportDeclaration: check,
          ExportAllDeclaration: check,
          ExportNamedDeclaration: check,
          ImportExpression: check,
          MemberExpression(node) {
            if (!bridge && (node.property.name ?? node.property.value) === 'tewioDesktop') {
              context.report({
                node,
                message: '桌面桥接统一通过 sdk/desktop-bridge 的 desktop() 访问'
              })
            }
          }
        }
      }
    }
  }
}
