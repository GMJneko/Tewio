import assert from 'node:assert/strict'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { SseFrameParser } from '../../src/renderer/src/sdk/sse-parser.ts'

export async function checkNotifications(
  page: Page,
  run: string,
  manifest: Record<string, string | number>,
  requestId: string,
  hold: (pending: Promise<void>) => void
): Promise<void> {
  const session = async (id: string): Promise<void> =>
    page
      .getByText('Session ' + id, { exact: true })
      .first()
      .click()
  const click = (title: string): Promise<void> =>
    page.getByTitle(title, { exact: true }).first().click()
  // A failed /compact has no assistant message. Show the original Pi error exactly once.
  const input = page.locator('[data-chat-input]')
  await input.fill('/compact')
  const stream = page.waitForResponse(/\/sessions\/test-B\/stream\?/)
  await input.press('Enter')
  const frames = new SseFrameParser().feed(await (await stream).text())
  const failure = frames.find((frame) => frame.event === 'session.execution.failed')
  assert.ok(failure)
  const compactError = JSON.parse(failure.data).event.data.error.message
  const notice = page.getByRole('alert')
  await notice.waitFor()
  assert.equal(await notice.textContent(), compactError)
  await notice.screenshot({ path: join(run, 'compact.png'), animations: 'disabled' })
  manifest.compact = 'original error'

  const dialog = page.getByRole('dialog')
  async function expectEmptyInbox(): Promise<void> {
    await click('待办与提醒')
    await dialog.waitFor()
    assert.equal(await dialog.getByRole('button', { name: /Session [AB]/ }).count(), 0)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }
  await page.getByTitle('中止当前执行').waitFor({ state: 'hidden' })
  await expectEmptyInbox()

  await input.fill('Invalid request')
  await input.press('Enter')
  const diagnostic = notice.filter({ hasText: requestId })
  await diagnostic.waitFor()
  assert.ok(await diagnostic.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await diagnostic.screenshot({ path: join(run, 'long-error.png'), animations: 'disabled' })
  manifest.diagnostic = 'wrapped'

  // A different command failure must still appear alongside the persisted turn error.
  await input.fill('/compact')
  await input.press('Enter')
  await notice.filter({ hasText: compactError }).waitFor()
  await diagnostic.waitFor()
  manifest.distinctErrors = await notice.count()
  assert.equal(manifest.distinctErrors, 2)

  // A foreground error stays in the conversation without becoming unread on navigation.
  const sidebar = page.locator('aside').first()
  const alerts = sidebar.getByLabel('未读错误')
  await page.getByTitle('中止当前执行').waitFor({ state: 'hidden' })
  assert.equal(await alerts.count(), 0)
  await session('A')
  assert.equal(await alerts.count(), 0)

  // Keep the provider pending until we switch views or abort through the composer.
  async function startPendingRequest(): Promise<() => void> {
    const gate = Promise.withResolvers<void>()
    hold(gate.promise)
    await input.fill('Invalid request')
    await input.press('Enter')
    await page.getByTitle('中止当前执行').waitFor()
    return gate.resolve
  }
  async function failInBackground(id: string, destination: string): Promise<void> {
    const release = await startPendingRequest()
    await sidebar.getByRole('button', { name: destination, exact: true }).click()
    release()
    const rows = sidebar.getByRole('button', { name: 'Session ' + id })
    await rows.getByLabel('未读错误').nth(1).waitFor()
  }
  const release = await startPendingRequest()
  const aborted = page.waitForResponse(/\/sessions\/test-A\/abort$/)
  await click('中止当前执行')
  assert.equal((await aborted).status(), 204)
  release()
  await page.getByTitle('中止当前执行').waitFor({ state: 'hidden' })
  await sidebar.getByRole('button', { name: '新建任务' }).click()
  assert.equal(await alerts.count(), 0)
  await expectEmptyInbox()
  await page.reload()
  await sidebar.getByText('Session A', { exact: true }).first().waitFor()
  await expectEmptyInbox()
  await session('A')
  await failInBackground('A', '新建任务')
  await session('A')
  await diagnostic.first().waitFor()
  assert.equal(await alerts.count(), 0)
  await failInBackground('A', '新建任务')
  await session('B')
  await failInBackground('B', 'Skill')
  await sidebar.getByRole('button', { name: /2 条未读/ }).waitFor()
  await click('待办与提醒')
  await dialog.screenshot({ path: join(run, 'notifications.png'), animations: 'disabled' })
  await dialog.getByRole('button', { name: /Session B/ }).click()
  await diagnostic.first().waitFor()
  assert.equal(await alerts.count(), 2)
  await failInBackground('B', '新建任务')
  assert.equal(await alerts.count(), 4)
  await click('待办与提醒')
  const markAll = dialog.getByRole('button', { name: '全部已读' })
  await markAll.click()
  assert.ok(await markAll.isDisabled())
  assert.equal(await alerts.count(), 0)
  await dialog.screenshot({ path: join(run, 'all-read.png'), animations: 'disabled' })
  await page.reload()
  await sidebar.getByText('Session B', { exact: true }).first().waitFor()
  await sidebar.getByRole('button', { name: '待办与提醒', exact: true }).waitFor()
  assert.equal(await alerts.count(), 0)
  await click('待办与提醒')
  assert.ok(await markAll.isDisabled())
  assert.equal(await dialog.getByRole('button', { name: /Session [AB]/ }).count(), 2)
  manifest.notifications = 'foreground excluded, background rearmed, read cards restored'
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await sidebar.getByRole('button', { name: '新建任务' }).click()
}
