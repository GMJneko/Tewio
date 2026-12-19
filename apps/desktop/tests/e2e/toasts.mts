import assert from 'node:assert/strict'
import { join } from 'node:path'
import type { Page } from 'playwright-core'

export async function checkToasts(
  page: Page,
  run: string,
  manifest: Record<string, string | number>
): Promise<void> {
  // Feedback must sit above the modal without pushing its contents or closing it on click.
  const settings = page.getByRole('dialog')
  const reload = settings.getByRole('button', { name: '重新加载', exact: true })
  const provider = settings.getByRole('heading', { name: 'Fixture', exact: true })
  await provider.waitFor()
  await settings.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished))
  })
  const providerBox = await provider.boundingBox()
  const toasts = page.getByRole('region', { name: /操作通知/ }).getByRole('listitem')
  await reload.click()
  await toasts.first().waitFor()
  manifest.toastCorners = await toasts.first().evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.borderRadius, style.getPropertyValue('corner-shape')].join(' ')
  })
  await page.screenshot({ path: join(run, 'toast.png'), animations: 'disabled', scale: 'css' })
  const first = await toasts.first().boundingBox()
  const width = await page.evaluate(() => window.innerWidth)
  assert.ok(
    first && first.y >= 0 && first.y < 50 && Math.abs(first.x + first.width / 2 - width / 2) < 2
  )
  assert.deepEqual(await provider.boundingBox(), providerBox)
  await reload.click()
  await settings.getByRole('button', { name: '重新加载', exact: true, disabled: false }).waitFor()
  assert.equal(await toasts.count(), 1)
  await page.route('**/providers/reload', (route) => route.abort('connectionfailed'), { times: 1 })
  await reload.click()
  await toasts.nth(1).waitFor()
  await page.screenshot({ path: join(run, 'toasts.png'), animations: 'disabled', scale: 'css' })
  const second = await toasts.nth(1).boundingBox()
  assert.ok(second && second.y >= first.y + first.height)
  await page.mouse.move(5, 5)
  await toasts.nth(1).waitFor({ state: 'detached', timeout: 4500 })
  assert.equal(await toasts.count(), 1)
  await toasts.getByRole('button', { name: '关闭通知' }).click()
  await toasts.waitFor({ state: 'detached' })
  assert.ok(await settings.isVisible())
  // A fresh error survives the initiating dialog and expires even with animations disabled.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/providers/reload', (route) => route.abort('connectionfailed'), { times: 1 })
  await reload.click()
  await toasts.waitFor()
  const errorShownAt = Date.now()
  await settings.getByRole('button', { name: '关闭设置' }).click()
  await settings.waitFor({ state: 'detached' })
  assert.ok(await toasts.isVisible())
  await toasts.waitFor({ state: 'detached', timeout: 8000 })
  assert.ok(Date.now() - errorShownAt > 5000)
  await page.emulateMedia({ reducedMotion: null })
  manifest.toasts = 'centered, deduplicated, stacked, dismissible, auto-expire across dialogs'
}
