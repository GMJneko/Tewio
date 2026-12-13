import { describe, expect, it } from 'vitest'
import type { ProviderInfo } from '@renderer/sdk/runtime-types'
import { groupAvailableModelsByProvider, resolveActiveModel } from './model-selection'

const PROVIDER_A: ProviderInfo = {
  id: 'company-gw',
  name: 'Company Gateway',
  source: 'custom',
  connected: true,
  connection_type: 'credential',
  credential_id: 'cred_1',
  supports_key: true,
  has_api_key: true,
  base_url: 'https://llm.internal.example/v1',
  api_protocol: 'openai-completions',
  models: [
    {
      id: 'qwen-coder',
      provider_id: 'company-gw',
      name: 'Qwen Coder 32B',
      variants: ['low', 'medium', 'high'],
      context_limit: 131072,
      output_limit: 16384,
      input_modalities: ['text'],
      is_custom: true
    },
    {
      id: 'deepseek-v3',
      provider_id: 'company-gw',
      name: 'deepseek-v3',
      variants: ['off', 'high'],
      context_limit: 0,
      output_limit: 0,
      input_modalities: ['text', 'image'],
      is_custom: true
    }
  ]
}

const PROVIDER_B: ProviderInfo = {
  id: 'openai',
  name: 'OpenAI',
  source: 'builtin',
  connected: true,
  connection_type: 'credential',
  credential_id: 'cred_2',
  supports_key: true,
  has_api_key: true,
  base_url: null,
  api_protocol: null,
  models: [
    {
      id: 'gpt-5',
      provider_id: 'openai',
      name: 'GPT-5',
      variants: ['low', 'high'],
      context_limit: 200000,
      output_limit: 32768,
      input_modalities: ['text', 'image'],
      is_custom: false
    }
  ]
}

const DISCONNECTED: ProviderInfo = {
  ...PROVIDER_B,
  id: 'anthropic',
  name: 'Anthropic',
  connected: false
}

describe('model-selection', () => {
  it('resolves active model with priority selected > default > first available', () => {
    const providers = [DISCONNECTED, PROVIDER_A, PROVIDER_B]

    expect(
      resolveActiveModel(
        providers,
        { provider_id: 'openai', model_id: 'gpt-5' },
        { provider_id: 'company-gw', model_id: 'qwen-coder' }
      )?.model.name
    ).toBe('GPT-5')

    expect(
      resolveActiveModel(providers, null, { provider_id: 'company-gw', model_id: 'deepseek-v3' })
        ?.model.id
    ).toBe('deepseek-v3')

    expect(resolveActiveModel(providers, null, null)?.model.name).toBe('Qwen Coder 32B')
    expect(resolveActiveModel([DISCONNECTED], null, null)).toBeNull()
  })

  it('groups connected models by provider and filters by provider name, model name, or id', () => {
    const providers = [DISCONNECTED, PROVIDER_A, PROVIDER_B]

    expect(groupAvailableModelsByProvider(providers, '').map((g) => g.provider.id)).toEqual([
      'company-gw',
      'openai'
    ])
    expect(
      groupAvailableModelsByProvider(providers, 'gpt').map((g) => ({
        provider: g.provider.id,
        models: g.models.map((m) => m.id)
      }))
    ).toEqual([{ provider: 'openai', models: ['gpt-5'] }])
    expect(
      groupAvailableModelsByProvider(providers, 'company').map((g) => g.models.length)
    ).toEqual([2])
  })
})
