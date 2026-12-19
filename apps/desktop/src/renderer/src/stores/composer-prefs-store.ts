/** 临时模型选择仅在窗口内有效，思考档位跨启动保留。 */
import { ThinkingLevelSchema, type ThinkingLevel } from '@tewio/protocol'
import type { ModelRef } from '@renderer/sdk/runtime-types'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { preferences } from './persist'

interface ComposerPrefs {
  selectedModel: ModelRef | null
  selectedThinkingLevel: ThinkingLevel | null
  setSelectedModel: (model: ModelRef | null) => void
  setSelectedThinkingLevel: (level: ThinkingLevel | null) => void
}

export const useComposerPrefsStore = create<ComposerPrefs>()(
  persist(
    (set) => ({
      selectedModel: null,
      selectedThinkingLevel: null,
      setSelectedModel: (selectedModel) => set({ selectedModel }),
      setSelectedThinkingLevel: (selectedThinkingLevel) => set({ selectedThinkingLevel })
    }),
    {
      ...preferences('composer', (read) => ({
        selectedThinkingLevel: ThinkingLevelSchema.safeParse(read('thinking_level')).data ?? null
      })),
      partialize: ({ selectedThinkingLevel }) => ({ selectedThinkingLevel })
    }
  )
)
