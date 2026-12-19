/** 按会话隔离草稿、附件读取和排队消息退回。 */
import { assertImageCount, readAttachments, type MessageDraft } from '@renderer/sdk/attachments'
import type { SessionQueue } from '@renderer/sdk/runtime-types'
import type { SessionAccess, SessionStoreState } from './state'

export function createSessionDrafts({ set, get }: SessionAccess) {
  const recovered = new Set<string>()
  const restore = (sessionId: string, returned: SessionQueue): void => {
    // 同一条退回消息可能先由 SSE 推送，再出现在重连快照里。按 ID 去重，保留内容相同的不同提交。
    const items = returned.filter((item) => !recovered.has(item.id))
    if (!items.length) return
    for (const item of items) recovered.add(item.id)
    const draft = get().drafts[sessionId]
    updateDraft(sessionId, {
      text: [draft?.text, ...items.map((item) => item.text)].filter(Boolean).join('\n\n'),
      images: [...(draft?.images ?? []), ...items.flatMap((item) => item.images ?? [])]
    })
  }
  const updateDraft = (key: string, patch: Partial<MessageDraft>): void => {
    set(({ drafts, activeSessionId, outgoingPrompt }) => ({
      // 用户开始修改退回的草稿后，旧气泡上的重试操作不再代表当前输入。
      ...(key === (activeSessionId ?? '') && outgoingPrompt && outgoingPrompt.failure !== null
        ? { outgoingPrompt: null }
        : {}),
      drafts: { ...drafts, [key]: { ...(drafts[key] ?? { text: '' }), ...patch } }
    }))
  }
  const clearSent = (key: string, sent: MessageDraft): void => {
    // 队列请求返回前可能有新的粘贴或退回，只移除已发送的附件。
    const current = get().drafts[key]
    if (!current) return
    updateDraft(key, {
      text: current.text === sent.text ? '' : current.text,
      files: current.files?.filter((file) => !sent.files?.includes(file)),
      images: current.images?.filter((image) => !sent.images?.includes(image))
    })
  }

  const actions: Pick<SessionStoreState, 'setDraft' | 'addAttachments'> = {
    setDraft: (patch) => updateDraft(get().activeSessionId ?? '', patch),
    addAttachments: async (files) => {
      const key = get().activeSessionId ?? ''
      const current = get().drafts[key]
      if (!files.length || get().submittingSessionIds[key]) return
      if (current?.reading) return set({ error: '请等待附件读取完成后再添加' })
      set({ error: null })
      updateDraft(key, { reading: true })
      try {
        const { localFiles, images } = await readAttachments(files)
        const draft = get().drafts[key]
        if (!draft) return
        // 读取期间草稿可能被编辑或收到退回的消息，只对本次添加的内容去重。
        const byPath = new Map(draft.files?.map((file) => [file.path, file]))
        for (const file of localFiles) byPath.set(file.path, file)
        const merged = [...(draft.images ?? [])]
        for (const image of images) {
          if (!merged.some((item) => item.mimeType === image.mimeType && item.data === image.data))
            merged.push(image)
        }
        assertImageCount(merged.length)
        updateDraft(key, { files: [...byPath.values()], images: merged, reading: false })
      } catch (error) {
        if (get().drafts[key]) updateDraft(key, { reading: false })
        if ((get().activeSessionId ?? '') === key)
          set({ error: error instanceof Error ? error.message : String(error) })
      }
    }
  }
  return { actions, restore, clearSent }
}
