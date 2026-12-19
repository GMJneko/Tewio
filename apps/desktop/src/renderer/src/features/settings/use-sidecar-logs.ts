import { useEffect, useState } from 'react'
import { desktop } from '@renderer/sdk/desktop-bridge'

/** 诊断、手动刷新和重启共用同一条读取路径，失败时保留最后一次成功的日志。 */
export function useSidecarLogs() {
  const [request, setRequest] = useState(0)
  const [result, setResult] = useState<{ logs: string[]; request: number; error?: string }>({
    logs: [],
    request: -1
  })
  useEffect(() => {
    let current = true
    void desktop()
      .getSidecarLogs()
      .then(
        (logs) => {
          if (current) setResult({ logs, request })
        },
        (error) => {
          if (current) setResult((old) => ({ ...old, error: String(error), request }))
        }
      )
    return () => {
      current = false
    }
  }, [request])
  return {
    logs: result.logs,
    logsError: result.error,
    loadingLogs: result.request !== request,
    handleRefreshLogs: () => setRequest((n) => n + 1)
  }
}
