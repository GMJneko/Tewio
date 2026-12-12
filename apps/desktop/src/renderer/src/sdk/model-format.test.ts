import { describe, expect, it } from 'vitest'
import type { LocalSettingsResponse, ProviderInfo } from '@renderer/sdk/runtime-types'
import {
  buildCustomProviderPayloadWithModels,
  buildCustomProviderUpsertPayload,
  buildSettingsUpdateWithDefaultModel,
  buildSettingsUpdateWithSkills,
  createEditCustomProviderDraft,
  createEmptyCustomModelDraft,
  createEmptyCustomProviderDraft,
  filterAndRankProviders,
  formatContextLimit,
  formatExtraInputModalitiesSummary,
  formatThinkingLevelsSummary,
  formatVariantLabel,
  parseCustomModelDraft,
  providerModelToCustomModel,
  toggleInputModality,
  toggleThinkingLevel
} from './model-format'

const SAMPLE_SETTINGS: LocalSettingsResponse = {
  default_model: { provider_id: 'company-gw', model_id: 'qwen-coder' },
  skills: ['/opt/team-skills']
}

const SAMPLE_CUSTOM_PROVIDER: ProviderInfo = {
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

describe('model-format', () => {
  it('derives a non-colliding slug and builds a custom provider payload', () => {
    const draft = createEmptyCustomProviderDraft()
    draft.name = 'Local Ollama'
    draft.baseUrl = 'http://127.0.0.1:11434/v1'
    draft.models = [
      {
        id: 'llama3.3',
        name: 'Llama 3.3',
        thinking_levels: ['off', 'low', 'high'],
        context_limit: 65536,
        output_limit: 8192,
        input_modalities: ['text']
      }
    ]

    const { providerId, isRenaming, payload } = buildCustomProviderUpsertPayload(
      draft,
      new Set(['deepseek', 'openai', 'company-gw'])
    )
    expect(providerId).toBe('local-ollama')
    expect(isRenaming).toBe(false)
    expect(payload.models).toHaveLength(1)
    expect(Object.hasOwn(payload, 'api_key')).toBe(false)
  })

  it('guards against renaming a custom provider with saved key without re-entering or clearing key', () => {
    const edit = createEditCustomProviderDraft(SAMPLE_CUSTOM_PROVIDER)
    edit.id = 'company-gw-v2'
    expect(() =>
      buildCustomProviderUpsertPayload(edit, new Set(['deepseek', 'company-gw']))
    ).toThrow()

    edit.apiKeyAction = 'set'
    edit.apiKeyInput = 'sk-rotated'
    const { providerId, isRenaming, payload } = buildCustomProviderUpsertPayload(
      edit,
      new Set(['deepseek', 'company-gw'])
    )
    expect(providerId).toBe('company-gw-v2')
    expect(isRenaming).toBe(true)
    expect(payload.api_key).toBe('sk-rotated')
  })

  it('validates custom model drafts, preserves stored keys on model-only updates, and rejects reserved IDs', () => {
    const validDraft = createEmptyCustomModelDraft()
    validDraft.id = 'claude-proxy'
    validDraft.name = 'Claude Proxy'
    validDraft.thinkingLevels = ['max', 'low', 'high']
    validDraft.contextLimit = '200000'
    validDraft.outputLimit = '32768'
    validDraft.inputModalities = ['image']
    expect(parseCustomModelDraft(validDraft)).toEqual({
      id: 'claude-proxy',
      name: 'Claude Proxy',
      thinking_levels: ['low', 'high', 'max'],
      context_limit: 200000,
      output_limit: 32768,
      input_modalities: ['text', 'image']
    })
    expect(toggleThinkingLevel(['low', 'high'], 'medium')).toEqual(['low', 'medium', 'high'])
    expect(toggleThinkingLevel(['low', 'medium', 'high'], 'medium')).toEqual(['low', 'high'])
    expect(formatThinkingLevelsSummary(['low', 'high', 'max'])).toBe('低 / 高 / Max')
    expect(formatThinkingLevelsSummary(['off', 'high'])).toBe('关闭 / 高')
    expect(formatVariantLabel('off')).toBe('关闭')
    expect(formatVariantLabel('custom-fast')).toBe('custom-fast')
    expect(formatThinkingLevelsSummary([])).toBeNull()
    expect(toggleInputModality(['text', 'image'], 'text')).toEqual(['text', 'image'])
    expect(toggleInputModality(['text'], 'image')).toEqual(['text', 'image'])
    expect(formatExtraInputModalitiesSummary(['text', 'image'])).toBe('图片')
    expect(formatExtraInputModalitiesSummary(['text'])).toBeNull()

    const badLimit = createEmptyCustomModelDraft()
    badLimit.id = 'bad-model'
    badLimit.contextLimit = '-100'
    expect(() => parseCustomModelDraft(badLimit)).toThrow()

    const payload = buildCustomProviderPayloadWithModels(
      SAMPLE_CUSTOM_PROVIDER,
      SAMPLE_CUSTOM_PROVIDER.models.map(providerModelToCustomModel)
    )
    expect(Object.hasOwn(payload, 'api_key')).toBe(false)
    expect(payload.models?.map((m) => m.id)).toEqual(['qwen-coder', 'deepseek-v3'])

    const colliding = createEmptyCustomProviderDraft()
    colliding.id = 'deepseek'
    colliding.name = 'Custom DeepSeek'
    colliding.baseUrl = 'https://proxy.example.com/v1'
    expect(() => buildCustomProviderUpsertPayload(colliding, new Set(['deepseek']))).toThrow()
  })

  it('builds minimal settings updates for default_model and skills', () => {
    const withDefault = buildSettingsUpdateWithDefaultModel(SAMPLE_SETTINGS, {
      provider_id: 'deepseek',
      model_id: 'deepseek-chat'
    })
    expect(withDefault).toEqual({
      default_model: { provider_id: 'deepseek', model_id: 'deepseek-chat' },
      skills: ['/opt/team-skills']
    })

    const withSkills = buildSettingsUpdateWithSkills(SAMPLE_SETTINGS, ['/a', '/b'])
    expect(withSkills).toEqual({
      default_model: { provider_id: 'company-gw', model_id: 'qwen-coder' },
      skills: ['/a', '/b']
    })
  })

  it('ranks popular built-in providers first, excludes custom providers from combobox, and formats limits', () => {
    const sampleProviders: ProviderInfo[] = [
      SAMPLE_CUSTOM_PROVIDER,
      {
        id: 'zeta',
        name: 'Zeta AI',
        source: 'builtin',
        connected: false,
        connection_type: null,
        credential_id: null,
        supports_key: true,
        has_api_key: false,
        base_url: null,
        api_protocol: null,
        models: []
      },
      {
        id: 'deepseek',
        name: 'DeepSeek',
        source: 'builtin',
        connected: false,
        connection_type: null,
        credential_id: null,
        supports_key: true,
        has_api_key: false,
        base_url: null,
        api_protocol: null,
        models: []
      },
      {
        id: 'no-key-provider',
        name: 'No Key',
        source: 'builtin',
        connected: false,
        connection_type: null,
        credential_id: null,
        supports_key: false,
        has_api_key: false,
        base_url: null,
        api_protocol: null,
        models: []
      }
    ]
    expect(filterAndRankProviders(sampleProviders, '').map((p) => p.id)).toEqual([
      'deepseek',
      'zeta'
    ])
    expect(filterAndRankProviders(sampleProviders, 'ZETA AI').map((p) => p.id)).toEqual(['zeta'])
    expect(formatContextLimit(1048576)).toBe('1049k')
    expect(formatContextLimit(1_000_000)).toBe('1M')
    expect(formatContextLimit(0)).toBeNull()
  })
})
