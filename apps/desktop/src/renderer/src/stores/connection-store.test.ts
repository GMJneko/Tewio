import { afterEach, expect, it, vi } from 'vitest'
import { useConnectionStore } from './connection-store'
import { useSettingsStore } from './settings-store'

afterEach(() => {
  vi.unstubAllGlobals()
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useSettingsStore.setState(useSettingsStore.getInitialState(), true)
})

it('keeps the last settings on read failure and rejects reads from a stopped runtime', async () => {
  const ready = {
    baseUrl: 'http://127.0.0.1:8123',
    status: 'ready',
    mode: 'managed',
    authToken: null,
    error: null
  }
  const restartSidecar = vi
    .fn()
    .mockResolvedValueOnce({ ...ready, status: 'error', error: 'start failed' })
    .mockResolvedValue(ready)
  vi.stubGlobal('window', {
    tewioDesktop: { getRuntimeConnection: async () => ready, restartSidecar }
  })
  const { initialize, restartSidecar: restart } = useConnectionStore.getState()
  await initialize()
  const first = useConnectionStore.getState().client
  const { refreshSettings } = useSettingsStore.getState()
  const settings = { default_model: null, skills: ['/team'] }
  const delayed = Promise.withResolvers<Response>()
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(settings))
      .mockRejectedValueOnce(Error('read failed'))
      .mockReturnValueOnce(delayed.promise)
      .mockResolvedValueOnce(Response.json({ ...settings, skills: ['/new'] }))
  )
  await refreshSettings()
  await refreshSettings()
  expect(useSettingsStore.getState()).toMatchObject({
    settings,
    settingsError: expect.stringContaining('read failed')
  })
  const pending = refreshSettings()
  await restart()
  expect(useConnectionStore.getState()).toMatchObject({ client: null, error: 'start failed' })
  await restart()
  expect(useConnectionStore.getState().client).not.toBe(first)
  await refreshSettings()
  delayed.resolve(Response.json(settings))
  await pending
  expect(useSettingsStore.getState()).toMatchObject({
    settings: { skills: ['/new'] },
    settingsError: null
  })
})
