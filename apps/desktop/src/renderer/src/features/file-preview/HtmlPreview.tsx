/** 预览当前编辑内容，不等待磁盘保存。预览文档使用独立来源和沙箱。 */
import { useEffect, useState } from 'react'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { InlineNotice } from '@renderer/ui/InlineNotice'

export function HtmlPreview({ text }: { text: string }): React.JSX.Element {
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      void desktop()
        .previewHtml(text)
        .then(
          (next) => {
            if (active) {
              setUrl(next)
              setError('')
            }
          },
          (err) => {
            if (active) setError(String(err))
          }
        )
    }, 180)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [text])
  if (error) return <InlineNotice message={error} className="m-2" />
  return url ? (
    <iframe
      className="min-h-0 w-full flex-1 border-0 bg-surface"
      title="HTML 实时预览"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      src={url}
    />
  ) : (
    <div className="flex-1" />
  )
}
