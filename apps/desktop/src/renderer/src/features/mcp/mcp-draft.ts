import type { McpConfig } from '@renderer/sdk/runtime-types'

export interface Field {
  id: string
  name: string
  value: string
  savedName?: string
}

function fields(values?: Record<string, string | null>): Field[] {
  return Object.keys(values ?? {}).map((name) => ({
    id: crypto.randomUUID(),
    name,
    savedName: name,
    value: ''
  }))
}

function encodeFields(rows: Field[], label: string): Record<string, string | null> {
  const values = new Map<string, string | null>()
  for (const row of rows) {
    const key = row.name.trim()
    if (!key || (!row.value && key !== row.savedName))
      throw Error(`请填写${label}的名称和值，或移除空行`)
    if (values.has(key)) throw Error(`${label}名称重复`)
    values.set(key, row.value || null)
  }
  return Object.fromEntries(values)
}

export function initialDraft(config?: McpConfig) {
  const local = config?.type === 'stdio' ? config : null
  const http = config?.type === 'http' ? config : null
  return {
    name: config?.name ?? '',
    enabled: config?.enabled ?? true,
    type: config?.type ?? 'stdio',
    limited: !!config?.workspace_dirs,
    projects: config?.workspace_dirs ?? [],
    command: local?.command ?? '',
    args: local?.args.join('\n') ?? '',
    cwd: local?.cwd ?? '',
    env: fields(local?.env),
    url: http?.url ?? '',
    headers: fields(http?.headers)
  }
}

/** 同一个草稿可用于保存和手动检测，已保存的敏感字段只携带保留标记。 */
export function encodeDraft(draft: ReturnType<typeof initialDraft>): McpConfig {
  const { type, limited, projects } = draft
  const scope = limited ? projects : null
  const common = { name: draft.name.trim(), enabled: draft.enabled, workspace_dirs: scope }
  if (!common.name) throw Error('请填写服务名称')
  if (limited && !projects.length) throw Error('请至少选择一个项目')
  return type === 'stdio'
    ? {
        ...common,
        type,
        command: draft.command.trim(),
        args: draft.args.split('\n').filter(Boolean),
        cwd: draft.cwd.trim() || null,
        env: encodeFields(draft.env, '环境变量')
      }
    : {
        ...common,
        type,
        url: draft.url.trim(),
        headers: encodeFields(draft.headers, '请求头')
      }
}
