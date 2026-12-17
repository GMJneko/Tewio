import { useState } from 'react'
import { Dialog } from 'radix-ui'
import { Maximize2, Minimize2, X } from 'lucide-react'
import type { MessageImage } from '@tewio/protocol'
import { cn } from '@renderer/ui/cn'

interface ImagePreviewProps {
  image: MessageImage
  index: number
  className: string
}

/** 草稿和历史消息共用的图片预览，可在适应窗口与原始尺寸之间切换。 */
export function ImagePreview({ image, index, className }: ImagePreviewProps): React.JSX.Element {
  const [actualSize, setActualSize] = useState(false)
  const label = `图片 ${index + 1}`
  const src = `data:${image.mimeType};base64,${image.data}`
  const action = actualSize ? '适应窗口' : '查看原始尺寸'
  const SizeIcon = actualSize ? Minimize2 : Maximize2

  return (
    <Dialog.Root onOpenChange={() => setActualSize(false)}>
      <Dialog.Trigger
        type="button"
        aria-label={`预览${label}`}
        className="max-w-full cursor-zoom-in rounded-control focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        <img className={className} alt={label} src={src} loading="lazy" draggable={false} />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="tewio-overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className="tewio-dialog h-fit w-fit overflow-hidden bg-surface shadow-floating"
        >
          <div className="flex min-w-48 items-center justify-between gap-5 py-2 pr-2 pl-4">
            <Dialog.Title className="text-ui font-medium text-fg">{label}</Dialog.Title>
            <div className="flex gap-1">
              <button
                type="button"
                title={action}
                aria-label={action}
                className="grid size-8 cursor-pointer place-items-center rounded-full text-fg-secondary hover:bg-hover"
                onClick={() => setActualSize(!actualSize)}
              >
                <SizeIcon className="size-4" />
              </button>
              <Dialog.Close
                title="关闭预览"
                aria-label="关闭预览"
                className="grid size-8 cursor-pointer place-items-center rounded-full text-fg-secondary hover:bg-hover"
              >
                <X className="size-4" />
              </Dialog.Close>
            </div>
          </div>
          <div className="max-h-[80vh] overflow-auto bg-subtle">
            <img
              alt={label}
              src={src}
              draggable={false}
              className={cn(
                'mx-auto',
                actualSize ? 'max-w-none' : 'max-h-[80vh] max-w-[92vw] object-contain'
              )}
            />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
