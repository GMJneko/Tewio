import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'

/** Simulate a lost submission before it reaches the runtime, then reply for real. */
export async function checkInteractionRetry(page: Page): Promise<void> {
  const input = page.locator('[data-chat-input]')
  await input.fill('询问测试数据库')
  await input.press('Enter')
  const answer = page.getByPlaceholder('或输入自定义回答...')
  await answer.fill('MySQL')
  const url = '**/interactions/*/reply'
  await page.route(url, (route) => route.abort('connectionfailed'), { times: 1 })
  await answer.press('Enter')
  await page.getByRole('alert').waitFor()
  assert.equal(await answer.inputValue(), 'MySQL')
  const accepted = page.waitForResponse(url)
  await answer.press('Enter')
  assert.ok((await accepted).ok())
  await answer.waitFor({ state: 'hidden' })
  await page.getByTitle('中止当前执行').waitFor({ state: 'hidden' })
}

/** Settings changed on disk must survive edits of unrelated fields. */
export async function checkRuntimeRestart(page: Page, workspace: string): Promise<void> {
  await page.getByTitle('打开工作台设置').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '运行时与诊断' }).click()
  await page.route('**/settings', (route) => route.abort('connectionfailed'), { times: 1 })
  const sessions = page.waitForRequest(/\/sessions\?limit=/)
  const skills = page.waitForRequest((request) => {
    const url = new URL(request.url())
    return url.pathname === '/skills' && url.searchParams.get('workspace_dir') === workspace
  })
  await dialog.getByRole('button', { name: '重启 Sidecar' }).click()
  const [request] = await Promise.all([sessions, skills])
  const url = new URL('/settings', request.url()).href
  const authorization = request.headers().authorization
  assert.ok(authorization, 'Missing authorization for managed runtime')
  const saved = await page.request.put(url, {
    headers: { Authorization: authorization },
    data: { skills: [workspace] }
  })
  assert.ok(saved.ok())
  await dialog.getByRole('button', { name: /模型与供应商/ }).click()
  await dialog.getByRole('alert').waitFor()
  // Editing a model is local to its row until confirmation.
  await dialog.getByTitle('编辑模型选项').first().click()
  const model = dialog.getByPlaceholder('留空则显示 Model ID')
  await model.fill('unsaved edit')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await model.waitFor({ state: 'hidden' })
  assert.equal(await dialog.getByText('unsaved edit', { exact: true }).count(), 0)
  await dialog.getByRole('button', { name: '添加供应商', exact: true }).click()
  await dialog.getByRole('combobox').click()
  await page.getByText('自定义 / OpenAI 兼容服务', { exact: true }).click()
  await dialog.getByRole('button', { name: '手动添加' }).click()
  await model.waitFor()
  await dialog.getByRole('button', { name: '关闭添加供应商面板' }).click()
  await model.waitFor({ state: 'hidden' })
  const updated = page.waitForResponse(
    (res) => res.url() === url && res.request().method() === 'PUT'
  )
  await dialog.getByRole('button', { name: '设为默认', exact: true }).first().click()
  assert.deepEqual((await (await updated).json()).skills, [workspace])
}
