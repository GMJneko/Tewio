/** 用户气泡保持纯文本，识别正文路径及附件序列化后的独立路径行。 */
import { createElement, useContext, type ReactNode } from 'react'
import { candidates, FileReferenceContext } from '@renderer/ui/markdown/file-references'

export function MessageText({ text }: { text: string }): React.JSX.Element {
  const Ref = useContext(FileReferenceContext)
  if (!Ref) return <>{text}</>
  const parts: ReactNode[] = []
  let inCode = false
  for (const [n, line] of text.split('\n').entries()) {
    if (n) parts.push('\n')
    if (/^\s*(```|~~~)/.test(line)) {
      inCode = !inCode
      parts.push(line)
      continue
    }
    if (inCode) {
      parts.push(line)
      continue
    }
    if (
      /^"(?:[^"\\]|\\["\\/])*"$/.test(line) &&
      Array.from(line).every((c) => c.charCodeAt(0) >= 32) &&
      /[\\/]/.test(line)
    ) {
      const raw: string = JSON.parse(line)
      parts.push(createElement(Ref, { key: n, raw }, raw))
      continue
    }
    let cursor = 0
    for (const { raw, index } of candidates(line)) {
      parts.push(line.slice(cursor, index), createElement(Ref, { key: n + '-' + index, raw }, raw))
      cursor = index + raw.length
    }
    parts.push(line.slice(cursor))
  }
  return <>{parts}</>
}
