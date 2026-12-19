import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function checkPromptSubmission(
  page: Page,
  run: string,
  manifest: Record<string, string | number>
): Promise<void> {
  const input = page.locator('[data-chat-input]')
  const main = page.locator('[data-chat-view="main"]')
  const meter = main.getByRole('meter', { name: '上下文窗口' })
  assert.equal(await meter.getAttribute('aria-valuenow'), '0')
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
  assert.equal(await meter.getAttribute('aria-valuenow'), '32')
  await main.locator('pre').getByText('sample.txt', { exact: true }).waitFor()
  await meter.hover()
  const usage = page.getByRole('tooltip')
  await usage.waitFor()
  assert.match(await usage.innerText(), /41K.*128K/s)
  assert.match(await usage.innerText(), /缓存命中率.*75%/s)
  await page.screenshot({
    path: join(run, 'context-usage.png'),
    scale: 'css',
    animations: 'disabled'
  })
  const picker = page.getByRole('dialog')
  await main.getByRole('button', { name: 'DeepSeek V4.1 Flash' }).click()
  await picker.getByText('Small window', { exact: true }).click()
  await picker.waitFor({ state: 'detached' })
  assert.equal(await meter.getAttribute('aria-valuenow'), '80')
  await main.getByRole('button', { name: 'Small window' }).click()
  await picker.getByText('DeepSeek V4.1 Flash', { exact: true }).click()
  await picker.waitFor({ state: 'detached' })
  await input.fill(prompt)
  await input.press('Enter')
  await page.getByTitle('sample.txt:2', { exact: true }).nth(1).waitFor()
  await page.getByTitle('中止当前执行').waitFor({ state: 'hidden' })
  assert.equal(await bubbles.count(), 2)
  // 第二次请求已经包含前文，不能把两轮用量相加。
  assert.equal(await meter.getAttribute('aria-valuenow'), '32')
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
  const confirmation = page.getByRole('alertdialog', { name: '从这里创建分支？' })
  const cancel = confirmation.getByRole('button', { name: '取消' })
  let forkRequests = 0
  const countFork = (request: Request) => {
    if (request.method() === 'POST' && request.url().endsWith('/fork')) forkRequests++
  }
  page.on('request', countFork)
  await forkHere.first().click()
  await cancel.waitFor()
  assert.ok(await cancel.evaluate((button) => button === document.activeElement))
  await page.screenshot({
    path: join(run, 'confirm-fork.png'),
    scale: 'css',
    animations: 'disabled'
  })
  await cancel.click()
  await confirmation.waitFor({ state: 'detached' })
  assert.equal(await input.inputValue(), '保留原会话草稿')
  assert.equal(forkRequests, 0)

  await forkHere.first().click()
  const fromReply = page.waitForResponse('**/sessions/*/fork')
  await confirmation.getByRole('button', { name: '创建分支', exact: true }).click()
  const response = await fromReply
  page.off('request', countFork)
  assert.equal(forkRequests, 1)
  assert.equal(response.status(), 201)
  assert.ok(response.request().postDataJSON().message_id)
  await assertReady('[fork]Example')
  await forkHere.first().waitFor()
  assert.equal(await meter.getAttribute('aria-valuenow'), '32')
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
  manifest.fork =
    'cancel, confirm once, reply boundary, independent follow-up, context menu and draft'

  // Leave the main execution waiting for user input while the temporary one runs.
  await input.fill('询问测试数据库')
  await input.press('Enter')
  const answer = page.getByPlaceholder('或输入自定义回答...')
  await answer.waitFor()
  // 关闭分支确认框不能同时收起主会话正在等待的交互。
  await forkHere.first().click()
  await confirmation.waitFor()
  await page.keyboard.press('Escape')
  await confirmation.waitFor({ state: 'detached' })
  assert.ok(await answer.isVisible())
  const openSide = page.getByRole('button', { name: '在侧边提问' }).first()
  const temporary = page.waitForResponse('**/sessions/*/fork')
  await openSide.click()
  const created = await temporary
  const { session_id: sideId, kind } = await created.json()
  assert.equal(kind, 'ephemeral')
  assert.ok(created.request().postDataJSON().initial_message)
  const side = page.getByRole('region', { name: 'Side Chat' })
  const sideMeter = side.getByRole('meter', { name: '上下文窗口' })
  assert.equal(await sideMeter.getAttribute('aria-valuenow'), '32')
  const sideInput = side.locator('[data-chat-input]')
  await sideInput.fill('仅在侧聊中追问')
  await sideInput.press('Enter')
  const quote = side.getByRole('button', { name: '引用到主会话' })
  await quote.waitFor()
  assert.equal(await sideMeter.getAttribute('aria-valuenow'), '50')
  assert.equal(await quote.count(), 1)
  assert.equal(await side.getByText(prompt, { exact: true }).count(), 0)
  assert.equal(await sidebar.getByText('仅在侧聊中追问').count(), 0)
  await answer.fill('PostgreSQL')
  await answer.press('Enter')
  await answer.waitFor({ state: 'hidden' })
  await page.getByTitle('中止当前执行').waitFor({ state: 'hidden' })
  const mainInput = main.locator('[data-chat-input]')
  assert.equal(await meter.getAttribute('aria-valuenow'), '32')
  manifest.context = 'window usage, cache hits, model switch, fork and independent side chat'
  await mainInput.fill('原草稿')
  await quote.click()
  assert.match(await mainInput.inputValue(), /^原草稿\n\n> Check/)
  await sideInput.fill('继续侧聊')
  await page.getByTitle('收起右侧边栏').click()
  await side.waitFor({ state: 'detached' })
  await openSide.click()
  await sideInput.waitFor()
  assert.equal(await sideInput.inputValue(), '继续侧聊')
  await session('Session B').click()
  await side.waitFor({ state: 'detached' })
  await session('Example').click()
  await sideInput.waitFor()
  assert.equal(await sideInput.inputValue(), '继续侧聊')
  await sideInput.press('Enter')
  await quote.nth(1).waitFor()
  // Markdown 仍可能在逐字显示。等最后一段代码渲染完成再记录并排视图。
  await side.locator('pre').getByText('sample.txt', { exact: true }).nth(1).waitFor()
  const bar = side.getByRole('group', { name: '侧聊来源与操作' })
  const panel = await side.boundingBox()
  const floating = await bar.boundingBox()
  const firstQuestion = await side.getByText('仅在侧聊中追问', { exact: true }).boundingBox()
  assert.ok(panel && floating && firstQuestion)
  assert.ok(floating.y > panel.y && floating.x > panel.x && floating.width < panel.width)
  assert.ok(floating.y + floating.height <= firstQuestion.y)
  await page.screenshot({ path: join(run, 'side-chat.png'), scale: 'css', animations: 'disabled' })

  // 在最窄的侧栏中滚动长对话，来源和保存操作仍留在顶部。
  const divider = page.getByRole('separator', { name: '调整右侧边栏宽度' })
  const handle = await divider.boundingBox()
  assert.ok(handle)
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + 250, handle.y + handle.height / 2, { steps: 6 })
  await page.mouse.up()
  await sideInput.fill('再举一个例子')
  await sideInput.press('Enter')
  await quote.nth(2).waitFor()
  await side.locator('pre').getByText('sample.txt', { exact: true }).nth(2).waitFor()
  const narrow = await side.boundingBox()
  const pinned = await bar.boundingBox()
  const save = side.getByRole('button', { name: '保存为分支' })
  const button = await save.boundingBox()
  assert.ok(narrow && pinned && button && narrow.width < panel.width)
  assert.ok(pinned.x > narrow.x && button.x + button.width < narrow.x + narrow.width)
  await side
    .getByText('仅在侧聊中追问', { exact: true })
    .evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  assert.equal((await bar.boundingBox())?.y, pinned.y)
  await page.screenshot({
    path: join(run, 'side-chat-narrow.png'),
    scale: 'css',
    animations: 'disabled'
  })
  const closed = page.waitForResponse(
    (response) => response.request().method() === 'DELETE' && response.url().endsWith('/' + sideId)
  )
  await save.click()
  assert.equal((await closed).status(), 204)
  await side.waitFor({ state: 'detached' })
  await page.getByText('继续侧聊', { exact: true }).first().waitFor()
  await session('Example').click()
  await marker.waitFor()
  assert.match(await input.inputValue(), /^原草稿/)
  await input.fill('')
  await openSide.click()
  await sideInput.waitFor()
  assert.equal(await quote.count(), 0)
  await page.getByRole('button', { name: '关闭 Side Chat' }).click()
  await side.waitFor({ state: 'detached' })
  manifest.sideChat =
    'concurrent execution, separate history, draft, quote, resume, floating header, save and discard'
}
