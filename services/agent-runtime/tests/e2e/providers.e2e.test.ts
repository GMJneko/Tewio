import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
    DiscoveredModel,
    LocalSettingsResponse,
    ProviderInfo,
    SkillInfo
} from '@tewio/protocol'
import { describe, expect, it } from 'vitest'
import { startFakeOpenAiServer } from './fake-openai.ts'
import { makeTempDir, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

describe('Provider management and discovery', () => {
    it('supports three-state custom provider api_key updates in auth.json and skill discovery priority', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-ws-')

        const globalSkillDir = join(tewioHome, 'skills', 'demo-skill')
        mkdirSync(globalSkillDir, { recursive: true })
        writeFileSync(
            join(globalSkillDir, 'SKILL.md'),
            '---\nname: demo-skill\ndescription: Global skill shadowed by workspace\n---\nGlobal\n'
        )

        const wsSkillDir = join(workspace, '.agents', 'skills', 'demo-skill')
        mkdirSync(wsSkillDir, { recursive: true })
        writeFileSync(
            join(wsSkillDir, 'SKILL.md'),
            '---\nname: demo-skill\ndescription: Workspace demo skill\n---\nInstructions\n'
        )

        const rt = await startTestRuntime({ tewioHome })
        try {
            const skillsRes = await fetch(
                `${rt.baseUrl}/skills?workspace_dir=${encodeURIComponent(workspace)}`,
                { headers: rt.authHeaders }
            )
            const skills = (await skillsRes.json()) as SkillInfo[]
            expect(skills).toEqual([
                expect.objectContaining({
                    name: 'demo-skill',
                    description: 'Workspace demo skill',
                    source: 'workspace'
                })
            ])

            const put1 = await fetch(`${rt.baseUrl}/providers/custom/dev-gw`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    name: 'Dev Gateway',
                    base_url: 'https://api.example.com/v1',
                    api_protocol: 'openai-completions',
                    api_key: 'sk-super-secret-key-99999999',
                    models: [
                        {
                            id: 'deepseek-chat',
                            name: 'DeepSeek Chat',
                            thinking_levels: ['low', 'medium', 'high'],
                            context_limit: 200000,
                            output_limit: 32768,
                            input_modalities: ['text', 'image']
                        }
                    ]
                })
            })
            expect(put1.status).toBe(200)
            const saved1 = (await put1.json()) as ProviderInfo
            expect(saved1.source).toBe('custom')
            expect(saved1.has_api_key).toBe(true)
            expect(saved1.models[0]).toMatchObject({
                id: 'deepseek-chat',
                provider_id: 'dev-gw',
                name: 'DeepSeek Chat',
                variants: ['low', 'medium', 'high'],
                context_limit: 200000,
                output_limit: 32768,
                input_modalities: ['text', 'image'],
                is_custom: true
            })
            expect(JSON.stringify(saved1)).not.toContain('sk-super-secret-key')

            const config = readFileSync(join(tewioHome, 'models.json'), 'utf8')
            expect(config).toContain('deepseek-chat')
            expect(config).not.toContain('sk-super-secret-key')
            expect(JSON.parse(readFileSync(join(tewioHome, 'auth.json'), 'utf8'))['dev-gw']).toEqual(
                { type: 'api_key', key: 'sk-super-secret-key-99999999' }
            )
            const put2 = await fetch(`${rt.baseUrl}/providers/custom/dev-gw`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    name: 'Dev Gateway',
                    base_url: 'https://api.example.com/v1',
                    api_protocol: 'openai-completions',
                    models: [
                        { id: 'deepseek-chat' },
                        { id: 'deepseek-reasoner', thinking_levels: ['off', 'xhigh', 'max'] }
                    ]
                })
            })
            expect(put2.status).toBe(200)
            const saved2 = (await put2.json()) as ProviderInfo
            expect(saved2.has_api_key).toBe(true)
            expect(saved2.models).toHaveLength(2)

            const put3 = await fetch(`${rt.baseUrl}/providers/custom/dev-gw`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    name: 'Dev Gateway',
                    base_url: 'https://api.example.com/v1',
                    api_protocol: 'openai-completions',
                    api_key: null,
                    models: [{ id: 'deepseek-reasoner' }]
                })
            })
            expect(put3.status).toBe(200)
            expect(await put3.json()).toMatchObject({ has_api_key: false, connected: false })
        } finally {
            await rt.close()
        }
    })

    it('lists Pi built-in providers, connects/rotates/disconnects API key, supports overlays, and syncs default_model', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const rt = await startTestRuntime({ tewioHome })
        try {
            const listRes = await fetch(`${rt.baseUrl}/providers`, {
                headers: rt.authHeaders
            })
            expect(listRes.status).toBe(200)
            const initialProviders = (await listRes.json()) as ProviderInfo[]
            expect(initialProviders.length).toBeGreaterThan(10)
            const openaiBefore = initialProviders.find((p) => p.id === 'openai')
            expect(openaiBefore).toBeDefined()
            expect(openaiBefore?.source).toBe('builtin')
            expect(openaiBefore?.supports_key).toBe(true)

            const connectRes = await fetch(`${rt.baseUrl}/providers/openai/connect`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({ api_key: 'sk-openai-first' })
            })
            expect(connectRes.status).toBe(200)
            const connected = (await connectRes.json()) as ProviderInfo
            expect(connected.id).toBe('openai')
            expect(connected.connected).toBe(true)
            expect(connected.connection_type).toBe('credential')
            expect(connected.has_api_key).toBe(true)
            expect(connected.models.length).toBeGreaterThan(0)

            // Add and delete a custom model overlay on a built-in provider
            const addBuiltinModelRes = await fetch(`${rt.baseUrl}/providers/openai/models`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    id: 'gpt-custom-preview',
                    name: 'GPT Custom Preview',
                    thinking_levels: ['low', 'high', 'max'],
                    context_limit: 256000,
                    output_limit: 32768,
                    input_modalities: ['text', 'image']
                })
            })
            expect(addBuiltinModelRes.status).toBe(200)
            const withCustomModel = (await addBuiltinModelRes.json()) as ProviderInfo
            const addedModel = withCustomModel.models.find((m) => m.id === 'gpt-custom-preview')
            expect(addedModel).toMatchObject({
                id: 'gpt-custom-preview',
                name: 'GPT Custom Preview',
                variants: ['low', 'high', 'max'],
                context_limit: 256000,
                output_limit: 32768,
                is_custom: true
            })

            const delBuiltinModelRes = await fetch(
                `${rt.baseUrl}/providers/openai/models?model_id=${encodeURIComponent('gpt-custom-preview')}`,
                { method: 'DELETE', headers: rt.authHeaders }
            )
            expect(delBuiltinModelRes.status).toBe(200)
            const afterDelCustomModel = (await delBuiltinModelRes.json()) as ProviderInfo
            expect(afterDelCustomModel.models.some((m) => m.id === 'gpt-custom-preview')).toBe(
                false
            )

            // Partial overlay on a native built-in model keeps native capabilities
            const nativeModel =
                connected.models.find((m) => m.variants.length > 0) ?? connected.models[0]
            const renameNativeRes = await fetch(`${rt.baseUrl}/providers/openai/models`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({ id: nativeModel.id, name: 'Renamed Native Model' })
            })
            expect(renameNativeRes.status).toBe(200)
            const config = JSON.parse(readFileSync(join(tewioHome, 'models.json'), 'utf8'))
            expect(config.providers.openai.modelOverrides[nativeModel.id]).toEqual({
                name: 'Renamed Native Model'
            })
            expect(config.providers.openai.models ?? []).toEqual([])
            const renamedProvider = (await renameNativeRes.json()) as ProviderInfo
            const renamedNative = renamedProvider.models.find((m) => m.id === nativeModel.id)
            expect(renamedNative).toMatchObject({
                name: 'Renamed Native Model',
                variants: nativeModel.variants,
                input_modalities: nativeModel.input_modalities,
                context_limit: nativeModel.context_limit,
                is_custom: true
            })

            const unrenameNativeRes = await fetch(
                `${rt.baseUrl}/providers/openai/models?model_id=${encodeURIComponent(nativeModel.id)}`,
                { method: 'DELETE', headers: rt.authHeaders }
            )
            expect(unrenameNativeRes.status).toBe(200)
            const restoredProvider = (await unrenameNativeRes.json()) as ProviderInfo
            expect(restoredProvider.models.find((m) => m.id === nativeModel.id)).toMatchObject({
                name: nativeModel.name,
                is_custom: false
            })

            const firstModelId = connected.models[0].id
            const saveDefaultRes = await fetch(`${rt.baseUrl}/settings`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    default_model: { provider_id: 'openai', model_id: firstModelId },
                    skills: []
                })
            })
            expect(saveDefaultRes.status).toBe(200)
            const savedSettings = (await saveDefaultRes.json()) as LocalSettingsResponse
            expect(savedSettings.default_model).toEqual({
                provider_id: 'openai',
                model_id: firstModelId
            })
            expect(existsSync(join(tewioHome, 'settings.json'))).toBe(true)

            const rotateRes = await fetch(`${rt.baseUrl}/providers/openai/connect`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({ api_key: 'sk-openai-second' })
            })
            expect(rotateRes.status).toBe(200)
            const rotated = (await rotateRes.json()) as ProviderInfo
            expect(rotated.connected).toBe(true)

            const disconnectRes = await fetch(`${rt.baseUrl}/providers/openai/connect`, {
                method: 'DELETE',
                headers: rt.authHeaders
            })
            expect(disconnectRes.status).toBe(204)

            const settingsAfterDisconnect = (await (
                await fetch(`${rt.baseUrl}/settings`, { headers: rt.authHeaders })
            ).json()) as LocalSettingsResponse
            expect(settingsAfterDisconnect.default_model).toBeNull()
        } finally {
            await rt.close()
        }
    })

    it('discovers models from a compatible endpoint before/after saving (and across restart) and runs a session via tewio.db', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-ws-')
        const fakeLlm = await startFakeOpenAiServer(
            [{ kind: 'text', chunks: ['Custom provider response!'] }],
            [
                {
                    id: 'company-coder',
                    name: 'Company Coder 32B',
                    context_length: 262144,
                    max_output_tokens: 32768
                },
                { id: 'company-fast', context_length: 65536 }
            ]
        )
        let rt = await startTestRuntime({ tewioHome })
        try {
            // 1. Discover models directly before saving
            const preRes = await fetch(`${rt.baseUrl}/providers/discover-models`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    base_url: fakeLlm.baseUrl,
                    api_protocol: 'openai-completions',
                    api_key: 'sk-discover-key'
                })
            })
            expect(preRes.status).toBe(200)
            const preModels = (await preRes.json()) as DiscoveredModel[]
            expect(preModels).toEqual([
                {
                    id: 'company-coder',
                    name: 'Company Coder 32B',
                    context_limit: 262144,
                    output_limit: 32768,
                    input_modalities: ['text']
                },
                {
                    id: 'company-fast',
                    name: null,
                    context_limit: 65536,
                    output_limit: null,
                    input_modalities: ['text']
                }
            ])
            expect(fakeLlm.requests[0].authorization).toBe('Bearer sk-discover-key')

            const putProviderRes = await fetch(`${rt.baseUrl}/providers/custom/company-gw`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    name: 'Company Gateway',
                    base_url: fakeLlm.baseUrl,
                    api_protocol: 'openai-completions',
                    api_key: 'sk-stored-gateway-key',
                    models: [
                        {
                            id: 'company-coder',
                            name: 'Company Coder 32B',
                            thinking_levels: ['low', 'medium', 'high'],
                            context_limit: 262144,
                            output_limit: 32768,
                            input_modalities: ['text']
                        },
                        { id: 'company-fast' }
                    ]
                })
            })
            expect(putProviderRes.status).toBe(200)
            const savedProvider = (await putProviderRes.json()) as ProviderInfo
            expect(savedProvider.source).toBe('custom')
            expect(savedProvider.has_api_key).toBe(true)

            const putSettingsRes = await fetch(`${rt.baseUrl}/settings`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    default_model: { provider_id: 'company-gw', model_id: 'company-coder' },
                    skills: []
                })
            })
            expect(putSettingsRes.status).toBe(200)

            // 3. Restart runtime to prove SQLite persistence & discovery across restarts
            await rt.close()
            rt = await startTestRuntime({ tewioHome })

            const postRes = await fetch(`${rt.baseUrl}/providers/discover-models`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({ custom_provider_id: 'company-gw' })
            })
            expect(postRes.status).toBe(200)
            expect(fakeLlm.requests[1].authorization).toBe('Bearer sk-stored-gateway-key')

            // Stored key must never be sent to a caller-supplied base_url
            const requestsBeforeHijack = fakeLlm.requests.length
            const hijackRes = await fetch(`${rt.baseUrl}/providers/discover-models`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    custom_provider_id: 'company-gw',
                    base_url: 'http://127.0.0.1:9/v1'
                })
            })
            expect(hijackRes.status).toBe(400)
            expect(fakeLlm.requests.length).toBe(requestsBeforeHijack)

            // 4. Start a session using default_model routed by Pi via tewio.db
            const startRes = await fetch(`${rt.baseUrl}/sessions/sess-custom-gw/start`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    prompt: 'Hello custom gateway',
                    workspace_dir: workspace,
                    thinking_level: 'high'
                })
            })
            expect(startRes.status).toBe(202)
            const events = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-custom-gw/stream`,
                rt.authHeaders
            )
            expect(events[events.length - 1].event.type).toBe('session.execution.succeeded')
            const chatReq = fakeLlm.requests[2]
            expect(chatReq.authorization).toBe('Bearer sk-stored-gateway-key')
            expect(chatReq.body.model).toBe('company-coder')
            expect(chatReq.body.reasoning_effort).toBe('high')

            // 5. Delete custom provider and confirm default_model is cleared
            const delRes = await fetch(`${rt.baseUrl}/providers/custom/company-gw`, {
                method: 'DELETE',
                headers: rt.authHeaders
            })
            expect(delRes.status).toBe(204)
            const afterSettings = (await (
                await fetch(`${rt.baseUrl}/settings`, { headers: rt.authHeaders })
            ).json()) as LocalSettingsResponse
            expect(afterSettings.default_model).toBeNull()
        } finally {
            await rt.close()
            await fakeLlm.close()
        }
    })
})
