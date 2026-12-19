import { FileCode, FileText } from 'lucide-react'
import { cn } from '@renderer/ui/cn'

interface BadgeSpec {
  bg: string
  label: string
  fontSize?: number
}

function getBadgeSpec(fileName: string): BadgeSpec | null {
  const dot = fileName.lastIndexOf('.')
  if (dot <= 0 || dot === fileName.length - 1) return null
  const ext = fileName.slice(dot + 1).toLowerCase()

  switch (ext) {
    case 'md':
    case 'markdown':
    case 'mdx':
      return { bg: '#2fb8ac', label: 'M', fontSize: 7.5 }
    case 'html':
    case 'htm':
      return { bg: '#e4562a', label: 'H', fontSize: 7.5 }
    case 'ts':
    case 'tsx':
    case 'mts':
    case 'cts':
      return { bg: '#3178c6', label: 'TS', fontSize: 6.1 }
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return { bg: '#d4a017', label: 'JS', fontSize: 6.1 }
    case 'json':
    case 'jsonc':
      return { bg: '#c0841a', label: '{}', fontSize: 6.2 }
    case 'css':
    case 'scss':
    case 'sass':
    case 'less':
      return { bg: '#2b74d6', label: '#', fontSize: 7.8 }
    case 'py':
    case 'pyi':
      return { bg: '#3b82c4', label: 'PY', fontSize: 6.1 }
    case 'go':
      return { bg: '#00add8', label: 'GO', fontSize: 6.0 }
    case 'rs':
      return { bg: '#b7410e', label: 'RS', fontSize: 6.1 }
    case 'sql':
      return { bg: '#6366f1', label: 'DB', fontSize: 6.0 }
    default:
      return null
  }
}

const CODE_EXT_RE =
  /\.(yaml|yml|toml|xml|svg|sh|bash|zsh|ps1|bat|c|cpp|h|hpp|java|kt|rb|php|swift|vue|svelte)$/i

/**
 * 统一标签、路径栏、工作区目录和消息引用的文件类型图标。
 */
export function FileTypeIcon({
  name,
  className = 'h-[15px] w-[15px]'
}: {
  name: string
  className?: string
}): React.JSX.Element {
  const base = name.split(/[\\/]/).pop() ?? name
  const badge = getBadgeSpec(base)

  if (badge) {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true" className={cn('shrink-0', className)}>
        <path
          d="M3 1.75A1.25 1.25 0 0 1 4.25.5h5.2c.33 0 .65.13.88.37l2.8 2.8c.24.23.37.55.37.88v9.7A1.25 1.25 0 0 1 12.25 15.5h-8A1.25 1.25 0 0 1 3 14.25v-12.5Z"
          fill={badge.bg}
        />
        <path d="M9.6.55v2.7c0 .5.4.9.9.9h2.95" fill="rgba(255,255,255,0.32)" />
        <text
          x="8"
          y="12.2"
          textAnchor="middle"
          fill="#ffffff"
          fontSize={badge.fontSize ?? 7}
          fontWeight="700"
          fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
        >
          {badge.label}
        </text>
      </svg>
    )
  }

  if (CODE_EXT_RE.test(base)) {
    return <FileCode className={cn('shrink-0 text-fg-secondary', className)} strokeWidth={1.75} />
  }
  return <FileText className={cn('shrink-0 text-fg-secondary', className)} strokeWidth={1.75} />
}
