import type { ReactNode } from 'react'

/**
 * Detail view descriptor rendered when any right-drawer widget expands in place.
 * 放在 shared 而非 shell/contracts，是为了让 stores 持有它时不依赖 shell；仅 `import type` React，无运行时依赖。
 */
export interface InspectorDetailDescriptor {
  id: string
  title: string
  subtitle?: string
  render: () => ReactNode
}
