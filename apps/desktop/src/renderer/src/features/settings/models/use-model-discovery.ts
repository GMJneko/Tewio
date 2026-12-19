import { useProvidersStore } from '@renderer/stores/providers-store'
import { useState } from 'react'
import type { DiscoveredModel, DiscoverModelsRequest } from '@renderer/sdk/runtime-types'

interface DiscoveryState {
  target: string
  loading: boolean
  error: string | null
  models: DiscoveredModel[]
}

/** 仅接受仍在显示的那次发现请求，关闭、替换面板后忽略迟到结果。 */
export function useModelDiscovery() {
  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null)
  const discoverModels = useProvidersStore((s) => s.discoverModels)
  const discover = async (target: string, body: DiscoverModelsRequest): Promise<void> => {
    const request: DiscoveryState = { target, loading: true, error: null, models: [] }
    setDiscovery(request)
    try {
      const models = await discoverModels(body)
      setDiscovery((current) =>
        current === request ? { ...request, loading: false, models } : current
      )
    } catch (error) {
      setDiscovery((current) =>
        current === request
          ? {
              ...request,
              loading: false,
              error: error instanceof Error ? error.message : String(error)
            }
          : current
      )
    }
  }
  return { discovery, discover, closeDiscovery: () => setDiscovery(null) }
}
