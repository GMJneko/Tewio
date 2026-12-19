import { toast } from './toast'

/** 统一显示复制结果。通知不包含剪贴板内容。 */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    toast.error('复制失败，请重试')
    return
  }
  toast.success('已复制到剪贴板')
}
