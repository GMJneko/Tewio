import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

const src = resolve(import.meta.dirname, 'src')
const levels = { http: 4, services: 3, engine: 2, clients: 1, extensions: 1, storage: 1, shared: 0 }

function modulePath(file) {
    return relative(src, file)
        .split(sep)
        .join('/')
        .replace(/\.[jt]s$/, '')
}

function typeOnly(node) {
    return (
        node.type === 'TSImportType' ||
        node.importKind === 'type' ||
        node.exportKind === 'type' ||
        (node.specifiers?.length &&
            node.specifiers.every(
                (item) => item.importKind === 'type' || item.exportKind === 'type'
            ))
    )
}

function storageContract(node, target) {
    if (!typeOnly(node)) return false
    if (target === 'storage/session-store') return true
    // 模型契约与具体实现同文件导出，只允许引用 ProviderCatalog。
    return (
        target === 'storage/models-store' &&
        node.specifiers?.length &&
        node.specifiers.every((item) => (item.imported ?? item.local).name === 'ProviderCatalog')
    )
}

/** 先解析相对路径，再按设计文档 §2 检查跨目录依赖，允许模块内部组织子目录。 */
function boundaries(context) {
    const file = resolve(context.filename)
    const owner = modulePath(file)
    if (owner === 'main' || owner === 'runtime') return {}
    const [from] = owner.split('/')

    function check(node, source = node.source?.value) {
        if (typeof source !== 'string') return
        if (source.startsWith('@earendil-works/pi-')) {
            if (owner.startsWith('engine/pi/') || from === 'extensions') return
            if (from === 'storage' && typeOnly(node)) return
            context.report({ node, message: 'Pi SDK 调用应放在 engine/pi 或 extensions 中' })
            return
        }
        if (!source.startsWith('.') && !isAbsolute(source)) return
        const target = modulePath(resolve(dirname(file), source))
        const [to] = target.split('/')
        if (from === to || (from === 'http' && target === 'config')) return
        if (from === 'engine' && to === 'storage') {
            if (storageContract(node, target)) return
            context.report({ node, message: 'engine 只能通过类型导入引用会话和模型存储契约' })
        } else if (!(levels[from] > levels[to])) {
            context.report({ node, message: `Runtime 分层禁止 ${from} 依赖 ${to}` })
        }
    }

    return {
        ImportDeclaration: check,
        ExportNamedDeclaration: check,
        ExportAllDeclaration: check,
        ImportExpression: check,
        TSImportType: check,
        CallExpression(node) {
            if (node.callee.name === 'require') check(node, node.arguments[0]?.value)
        }
    }
}

export default {
    meta: { name: 'runtime' },
    rules: { boundaries: { create: boundaries } }
}
