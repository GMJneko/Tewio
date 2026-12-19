import { expect, it, vi } from 'vitest'

it('retains saved projects, widths and thinking across upgrade without persisting transient UI choices', async () => {
  const values = new Map([
    ['tewio.desktop.saved_workspaces', '["/first"]'],
    ['tewio.desktop.selected_workspace', '/first'],
    ['tewio.desktop.thinking_level', 'low'],
    ['tewio.desktop.right_panel_width', '660']
  ])
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key)
    }
  })
  try {
    const { useWorkspaceStore } = await import('./workspace-store')
    const { useLayoutStore } = await import('./layout-store')
    const { useComposerPrefsStore } = await import('./composer-prefs-store')
    expect(useWorkspaceStore.getState().selectedWorkspaceDir).toBe('/first')
    expect(useLayoutStore.getState().rightPanelWidth).toBe(660)
    expect(useComposerPrefsStore.getState().selectedThinkingLevel).toBe('low')
    useLayoutStore.getState().setInspectorMode('closed')
    useWorkspaceStore.getState().addWorkspace('/second')
    useComposerPrefsStore.getState().setSelectedModel({ provider_id: 'p', model_id: 'tmp' })
    useComposerPrefsStore.getState().setSelectedThinkingLevel('high')
    vi.resetModules()
    const fresh = await import('./workspace-store')
    expect(fresh.useWorkspaceStore.getState()).toMatchObject({
      savedWorkspaces: ['/second', '/first'],
      selectedWorkspaceDir: '/second'
    })
    expect((await import('./layout-store')).useLayoutStore.getState()).toMatchObject({
      rightPanelWidth: 660,
      inspectorMode: 'floating'
    })
    expect((await import('./composer-prefs-store')).useComposerPrefsStore.getState()).toMatchObject(
      { selectedModel: null, selectedThinkingLevel: 'high' }
    )
  } finally {
    vi.unstubAllGlobals()
    vi.resetModules()
  }
})
