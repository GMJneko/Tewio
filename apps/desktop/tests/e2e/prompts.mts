import { join } from 'node:path'
import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'

export async function checkPromptSubmission(
  page: Page,
  run: string,
  manifest: Record<string, string | number>
): Promise<void> {
  const input = page.locator('[data-chat-input]')
  // Stall the browser transport before acceptance, then disconnect once and retry for real.
  const prompt = '检查示例文件'
  const bubbles = page.locator('main').getByText(prompt, { exact: true }).and(page.locator('div'))
  const startup = page.getByText('正在启动任务', { exact: true })
  const network = Promise.withResolvers<void>()
  const startUrl = '**/sessions/*/start'
  await page.route(
    startUrl,
    async (route) => {
      await network.promise
      await route.abort('connectionfailed')
    },
    { times: 1 }
  )
  await input.fill(prompt)
  await input.press('Enter')
  await startup.waitFor()
  assert.equal(await bubbles.count(), 1)
  assert.equal(await input.inputValue(), '')
  const bubbleBox = await bubbles.boundingBox()
  const startupBox = await startup.boundingBox()
  assert.ok(bubbleBox && startupBox && bubbleBox.y + bubbleBox.height <= startupBox.y)
  await page.screenshot({ path: join(run, 'sending.png'), scale: 'css' })
  network.resolve()
  const retry = page.getByRole('button', { name: '重试发送' })
  await retry.waitFor()
  assert.equal(await input.inputValue(), prompt)
  assert.equal(await bubbles.count(), 1)
  assert.equal(await startup.count(), 0)
  await page.screenshot({ path: join(run, 'rejected.png'), scale: 'css' })

  // HTTP acceptance alone must not remove the bubble before the first SSE message.
  const streamGate = Promise.withResolvers<void>()
  const streamUrl = '**/sessions/*/stream?*'
  await page.route(
    streamUrl,
    async (route) => {
      await streamGate.promise
      await route.continue()
    },
    { times: 1 }
  )
  const subscribed = page.waitForRequest(streamUrl)
  await retry.click()
  await subscribed
  assert.equal(await bubbles.count(), 1)
  assert.equal(await input.inputValue(), '')
  streamGate.resolve()
  await page.getByTitle('sample.txt:2', { exact: true }).first().waitFor()
  await page.getByTitle('中止当前执行').waitFor({ state: 'hidden' })
  assert.equal(await bubbles.count(), 1)
  await input.fill(prompt)
  await input.press('Enter')
  await page.getByTitle('sample.txt:2', { exact: true }).nth(1).waitFor()
  await page.getByTitle('中止当前执行').waitFor({ state: 'hidden' })
  assert.equal(await bubbles.count(), 2)
  // A rejected follow-up is editable. Editing invalidates retry for the original draft.
  await page.route(startUrl, (route) => route.abort('connectionfailed'), { times: 1 })
  await input.fill(prompt)
  await input.press('Enter')
  await retry.waitFor()
  assert.equal(await bubbles.count(), 3)
  assert.equal(await input.inputValue(), prompt)
  await input.fill('修改后的内容')
  await retry.waitFor({ state: 'detached' })
  assert.equal(await bubbles.count(), 2)
  assert.equal(await input.inputValue(), '修改后的内容')
  manifest.prompt = 'bubble before startup, retry, identical turns, edit after rejection'
}
