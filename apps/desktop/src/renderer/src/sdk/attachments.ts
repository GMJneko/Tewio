import { desktop } from '@renderer/sdk/desktop-bridge'
import {
  ImageMimeTypeSchema,
  MAX_IMAGE_BYTES,
  MAX_MESSAGE_IMAGES,
  type MessageImage,
  type UserInput
} from '@tewio/protocol'

/** 读取原图并校验能否解码，保留原始字节交给 Pi 按模型要求缩放。 */
async function readImage(file: File, mimeType: MessageImage['mimeType']): Promise<MessageImage> {
  if (file.size > MAX_IMAGE_BYTES)
    throw new Error(`图片不能超过 ${MAX_IMAGE_BYTES / 1024 / 1024} MiB：${file.name}`)
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error(`图片读取失败：${file.name}`, { cause: reader.error }))
    reader.readAsDataURL(file)
  })
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch (cause) {
    throw new Error(`图片无法解码：${file.name}`, { cause })
  }
  return { mimeType, data: url.slice(url.indexOf(',') + 1) }
}

interface LocalFile {
  path: string
  size: number
}

/** 草稿中的本地文件到提交时才转成路径引用，不预读文件内容。 */
export interface MessageDraft extends UserInput {
  files?: LocalFile[]
  reading?: boolean
}

export function draftText({ text, files }: MessageDraft): string {
  const paths = files?.map(({ path }) => JSON.stringify(path)).join('\n')
  return [text.trim(), paths && `本地文件：\n${paths}`].filter(Boolean).join('\n\n')
}

export function assertImageCount(count: number): void {
  if (count > MAX_MESSAGE_IMAGES)
    throw new Error(`每条消息最多可添加 ${MAX_MESSAGE_IMAGES} 张图片，请先移除部分图片`)
}

/** 粘贴、拖放和文件选择共享同一条读取路径。任一附件失败时整批拒绝。 */
export async function readAttachments(files: File[]): Promise<{
  localFiles: LocalFile[]
  images: MessageImage[]
}> {
  const localFiles: LocalFile[] = []
  const photos: { file: File; mimeType: MessageImage['mimeType'] }[] = []
  for (const file of files) {
    const mime = ImageMimeTypeSchema.safeParse(file.type)
    if (mime.success) {
      photos.push({ file, mimeType: mime.data })
    } else {
      const path = desktop().getPathForFile(file)
      if (!path) throw new Error(`无法获取本地文件路径：${file.name}`)
      localFiles.push({ path, size: file.size })
    }
  }
  // 先限制单批解码量，合并草稿时再按去重后的总数校验。
  assertImageCount(photos.length)
  const images = await Promise.all(photos.map(({ file, mimeType }) => readImage(file, mimeType)))
  return { localFiles, images }
}
