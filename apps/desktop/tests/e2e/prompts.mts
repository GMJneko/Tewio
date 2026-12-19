import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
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

  const skill = join(run, 'repo', '.agents', 'skills', 'review-changes')
  await mkdir(skill, { recursive: true })
  const body = 'Private skill instructions'
  await writeFile(
    join(skill, 'SKILL.md'),
    `---\nname: review-changes\ndescription: Review\n---\n${body}`
  )
  const prompts = join(run, 'repo', '.pi', 'prompts')
  await mkdir(prompts, { recursive: true })
  await writeFile(join(prompts, 'plan.md'), 'Create a plan for $1')
  const name = '/skill:review-changes'
  const marker = page.getByTitle(name, { exact: true })
  await input.fill('/skill:rev')
  await page.getByRole('option', { name: /review-changes/ }).waitFor()
  assert.equal(await marker.count(), 0)
  await input.press('Tab')
  await page.keyboard.insertText('检查改动')
  await marker.waitFor()
  assert.equal(await marker.innerText(), 'review-changes')
  assert.equal(await input.inputValue(), name + ' 检查改动')
  await page.getByRole('listbox', { includeHidden: true }).waitFor({ state: 'detached' })
  await page.screenshot({ path: join(run, 'command-input.png'), scale: 'css' })
  await input.press('Enter')
  await page.getByTitle('sample.txt:2', { exact: true }).nth(2).waitFor()
  await page.getByTitle('中止当前执行').waitFor({ state: 'hidden' })
  await marker.waitFor()
  assert.match(await marker.locator('..').innerText(), /检查改动/)
  assert.equal(await page.getByText(body).count(), 0)
  await input.fill('/plan 下一步')
  const plan = page.getByTitle('/plan', { exact: true })
  await plan.waitFor()
  await page.screenshot({ path: join(run, 'command-history.png'), scale: 'css' })
  await input.press('ControlOrMeta+a')
  await input.press('ArrowLeft')
  await input.press('ArrowRight')
  await plan.waitFor({ state: 'hidden' })
  await page.keyboard.insertText('unknown-')
  assert.equal(await input.inputValue(), '/unknown-plan 下一步')
  assert.equal(await plan.count(), 0)
  await input.fill('')
  await page.locator('aside').first().getByText('Session B', { exact: true }).first().click()
  await marker.waitFor({ state: 'detached' })
  await page.locator('aside').first().getByText('Example', { exact: true }).first().click()
  await marker.waitFor()
  assert.equal(await page.getByText(body).count(), 0)
  manifest.commands = 'skill completion, arguments, pasted template, editing, session history'

  const sidebar = page.locator('aside').first()
  const session = (title: string) => sidebar.getByText(title, { exact: true }).first()
  const forkHere = page.getByRole('button', { name: '从这里创建分支' })
  const assertReady = async (title: string) => {
    await session(title).waitFor()
    await page.waitForFunction(() => document.activeElement?.matches('[data-chat-input]'))
    assert.equal(await input.inputValue(), '')
  }
  await input.fill('保留原会话草稿')
  const fromReply = page.waitForResponse('**/sessions/*/fork')
  await forkHere.first().click()
  const response = await fromReply
  assert.equal(response.status(), 201)
  assert.ok(response.request().postDataJSON().message_id)
  await assertReady('[fork]Example')
  await forkHere.first().waitFor()
  assert.equal(await forkHere.count(), 1)
  assert.equal(await bubbles.count(), 1)
  assert.equal(await marker.count(), 0)
  await page.screenshot({ path: join(run, 'fork-reply.png'), scale: 'css' })
  await input.fill('分支的独立追问')
  await input.press('Enter')
  await forkHere.nth(1).waitFor()
  await page.getByTitle('中止当前执行').waitFor({ state: 'hidden' })
  await session('Session B').click({ button: 'right' })
  const full = page.waitForResponse('**/sessions/test-B/fork')
  await page.getByRole('menuitem', { name: '创建分支', exact: true }).click()
  const fullResponse = await full
  assert.equal(fullResponse.status(), 201)
  assert.deepEqual(fullResponse.request().postDataJSON(), {})
  await assertReady('[fork]Session B')
  await page.getByText('Read the example', { exact: true }).first().waitFor()
  await session('Example').click()
  await marker.waitFor()
  assert.equal(await input.inputValue(), '保留原会话草稿')
  assert.equal(await page.getByText('分支的独立追问', { exact: true }).count(), 0)
  assert.equal(await forkHere.count(), 3)
  await input.fill('')
  manifest.fork = 'reply boundary, independent follow-up, background session menu and source draft'
}
