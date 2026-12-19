import { checkInteractionRetry, checkRuntimeRestart } from './recovery.mts'
/** Exercise built Electron, its managed sidecar, real Git and the local file bridge. */
import { _electron, type Page, type Locator, type ElectronApplication } from 'playwright-core'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, writeFile, symlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { SseFrameParser } from '../../src/renderer/src/sdk/sse-parser.ts'

const run = await mkdtemp(join(tmpdir(), 'tewio-sidebar-'))
console.log('Artifacts', run)
const root = join(run, 'repo')
const file = join(root, 'sample.txt')
await mkdir(root)
await writeFile(file, 'one\ntwo')
await writeFile(join(run, 'outside.txt'), 'outside')
await mkdir(join(root, 'docs'))
await writeFile(
  join(root, 'docs', 'guide.md'),
  '# Notes\n\nRead [next](./next.md)\n\n../sample.txt:1\n\n## 发布检查\n\n- [x] 预览 Markdown\n- [ ] 核对自动保存\n\n| 功能 | 状态 |\n| --- | --- |\n| 快捷键 | 可用 |\n'
)
await writeFile(join(root, 'docs', 'next.md'), '# Linked document')
await writeFile(join(root, 'example.ts'), 'const answer: number = 42')
await writeFile(join(root, 'index.html'), '<style>h1 {color:teal}</style><h1>Before</h1>')
await symlink(file, join(root, 'alias.txt'))
execFileSync('git', ['init', '-q'], { cwd: root })
const env: NodeJS.ProcessEnv = { ...process.env, TEWIO_HOME: join(run, 'home') }
for (const k of [
  'TEWIO_RUNTIME_URL',
  'TEWIO_RUNTIME_ENTRY',
  'RUNTIME_AUTH_TOKEN',
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_RENDERER_URL'
])
  delete env[k]
let loads = 0
let holdFailure: Promise<void> | undefined
const requestId = 'req_' + 'ab12'.repeat(36)
const server = createServer((req, res) => {
  if (req.method === 'POST') {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', async () => {
      if (body.includes('Invalid request')) {
        await holdFailure
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'Invalid request\n' + requestId } }))
        return
      }
      const last = JSON.parse(body).messages.at(-1)
      if (
        last?.role === 'user' &&
        JSON.stringify(last.content).includes('询问测试数据库') &&
        !body.includes('会话标题')
      ) {
        const call = {
          index: 0,
          id: 'ask',
          type: 'function',
          function: {
            name: 'ask_user_question',
            arguments: JSON.stringify({
              questions: [
                {
                  id: 'db',
                  question: '选用哪个数据库？',
                  options: [{ label: 'SQLite' }, { label: 'PostgreSQL' }]
                }
              ]
            })
          }
        }
        const delta = { role: 'assistant', tool_calls: [call] }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.end(
          'data: ' +
            JSON.stringify({ choices: [{ index: 0, delta, finish_reason: 'tool_calls' }] }) +
            '\n\ndata: [DONE]\n\n'
        )
        return
      }
      const content = body.includes('会话标题')
        ? 'Example'
        : 'Check `sample.txt:2` and [outside](../outside.txt). Open docs/guide.md\n\n```\nsample.txt\n```'
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end(
        'data: ' +
          JSON.stringify({
            choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }]
          }) +
          '\n\ndata: [DONE]\n\n'
      )
    })
  } else {
    if (req.url === '/demo') loads++
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<title>Sidecar demo</title><input id="note"><a href="/next">Next</a>')
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const address = server.address()
assert.ok(address && typeof address !== 'string')
const host = 'http://127.0.0.1:' + address.port
async function seed(): Promise<void> {
  const child = spawn(
    process.execPath,
    [
      resolve('../../services/agent-runtime/dist/main.js'),
      '--mode',
      'local',
      '--host',
      '127.0.0.1',
      '--port',
      '0'
    ],
    { cwd: run, env, stdio: ['ignore', 'pipe', 'inherit'], timeout: 40000 }
  )
  const closed = once(child, 'close')
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const base = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
      if (!base) continue
      const provider = await fetch(base + '/providers/custom/fixture', {
        method: 'PUT',
        body: JSON.stringify({
          name: 'Fixture',
          base_url: host + '/v1',
          api_key: 'fixture',
          models: [{ id: 'test-model' }]
        })
      })
      assert.ok(provider.ok, await provider.text())
      for (const id of ['A', 'B', 'C']) {
        const url = base + '/sessions/test-' + id
        const start = await fetch(url + '/start', {
          method: 'POST',
          body: JSON.stringify({
            workspace_dir: root,
            prompt: 'Read the example',
            model: { provider_id: 'fixture', model_id: 'test-model' }
          })
        })
        assert.ok(start.ok, await start.text())
        const stream = await (await fetch(url + '/stream')).text()
        assert.match(stream, /sample.txt/)
        const title = await fetch(url, {
          method: 'PATCH',
          body: JSON.stringify({ title: 'Session ' + id })
        })
        assert.ok(title.ok, await title.text())
      }
      return
    }
    throw Error('No runtime')
  } finally {
    child.kill()
    await closed
  }
}

async function guestVisible(expected: boolean): Promise<void> {
  for (let n = 0; n < 60; n++) {
    const visible = await app!.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.some(
        (v) =>
          v.getVisible() &&
          'webContents' in v &&
          v.webContents !== BrowserWindow.getAllWindows()[0].webContents
      )
    )
    if (visible === expected) return
    await delay(50)
  }
  throw Error('Unexpected browser visibility, expected ' + expected)
}
let app: ElectronApplication | null = null,
  page!: Page
async function start(): Promise<void> {
  app = await _electron.launch({
    args: ['--user-data-dir=' + join(run, 'profile'), '.'],
    env: env as Record<string, string>,
    timeout: 20000
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => console.error(e.message))
}
const session = async (id: string): Promise<void> =>
  page
    .getByText('Session ' + id, { exact: true })
    .first()
    .click()
const click = (title: string): Promise<void> =>
  page.getByTitle(title, { exact: true }).first().click()
const tab = (name: string): Locator => page.getByRole('tab', { name, exact: true })
const choose = async (name: string): Promise<void> => {
  await click('新建标签页')
  await page.getByRole('menuitem', { name }).click()
}
const editor = (): Locator => page.getByLabel('文件编辑器')
async function replaceCode(code: string): Promise<void> {
  await editor().click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(code)
}
const sourceText = (): Promise<string> =>
  editor()
    .locator('.cm-line')
    .allTextContents()
    .then((lines) => lines.join('\n'))
const writable = (): Promise<boolean> =>
  editor()
    .getAttribute('contenteditable')
    .then((value) => value === 'true')
const manifest: Record<string, string | number> = {}
async function disk(expected: string): Promise<void> {
  for (let n = 0; n < 80; n++) {
    if ((await readFile(file, 'utf8')) === expected) return
    await delay(50)
  }
  assert.equal(await readFile(file, 'utf8'), expected)
}
try {
  await seed()
  await start()
  await session('A')
  await click('展开右侧详情边栏')
  const launcher = page.getByRole('group', { name: '侧栏启动页' })
  await launcher.getByRole('button', { name: '打开当前工作区' }).waitFor()
  await page.screenshot({
    path: join(run, 'launcher-window.png'),
    animations: 'disabled',
    scale: 'css'
  })
  const launchBox = await launcher.boundingBox()
  assert.ok(launchBox)
  await page.screenshot({
    path: join(run, 'launcher.png'),
    scale: 'css',
    clip: {
      x: launchBox.x - 20,
      y: launchBox.y - 24,
      width: launchBox.width + 40,
      height: launchBox.height + 48
    }
  })
  await launcher.getByRole('button', { name: '打开当前工作区' }).click()
  await page.screenshot({ path: join(run, 'tree.png'), scale: 'css' })
  await click('docs')
  await page.getByTitle('docs/next.md', { exact: true }).waitFor()
  await click('index.html')
  assert.equal(await page.getByTitle('预览', { exact: true }).getAttribute('aria-pressed'), 'true')
  await click('分栏')
  const frame = page.frameLocator('iframe[title="HTML 实时预览"]')
  await frame.getByText('Before').waitFor()
  await replaceCode(
    '<style>h1 { color: teal }</style>\n<h1>After</h1>\n<p>实时预览</p>\n<script>document.title="updated"</script>'
  )
  await frame.getByText('After').waitFor()
  assert.equal(
    await frame.getByText('After').evaluate((el) => getComputedStyle(el).color),
    'rgb(0, 128, 128)'
  )
  assert.equal(await frame.locator('body').evaluate((el) => el.ownerDocument.title), 'updated')
  manifest.html = 'live'
  assert.equal(
    await frame
      .locator('body')
      .evaluate((el) => typeof Reflect.get(el.ownerDocument.defaultView!, 'tewioDesktop')),
    'undefined'
  )
  await page.screenshot({ path: join(run, 'html.png'), scale: 'css' })
  await click('关闭 index.html')
  await page.getByTitle('docs/next.md', { exact: true }).waitFor()
  await click('example.ts')
  await editor().locator('.cm-line span').first().waitFor()
  const colors = await editor()
    .locator('.cm-line span')
    .evaluateAll((nodes) => [...new Set(nodes.map((el) => getComputedStyle(el).color))])
  assert.ok(colors.length >= 2)
  manifest.syntax = 'TypeScript'
  await page.screenshot({ path: join(run, 'typescript.png'), scale: 'css' })
  await editor().click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Tab')
  assert.equal(await sourceText(), '  ')
  await replaceCode('const answer: number = 43')
  await click('关闭 example.ts')
  await tab('example.ts').waitFor({ state: 'detached' })
  assert.equal(await readFile(join(root, 'example.ts'), 'utf8'), 'const answer: number = 43')
  await click('sample.txt')
  await editor().waitFor()
  await click('新建标签页')
  await page.getByRole('menu').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'hidden' })
  await tab('sample.txt').waitFor()
  assert.equal(await page.getByRole('tab').count(), 2)
  await choose('打开当前工作区')
  await page.getByText('alias.txt', { exact: true }).last().click()
  await editor().waitFor()
  await tab('sample.txt').waitFor()
  assert.equal(await page.getByRole('tab').count(), 2)
  manifest.tabs = (await page.getByRole('tab').allTextContents()).join(',')
  await choose('打开浏览器')
  await page.getByText('内嵌浏览器', { exact: true }).waitFor()
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await page.screenshot({ path: join(run, 'browser-start.png'), scale: 'css' })
  await page.getByLabel('网址').fill(host + '/demo')
  await page.getByLabel('网址').press('Enter')
  await tab('Sidecar demo').waitFor()
  await guestVisible(true)
  const guest = await app!.evaluate(
    ({ webContents }, url) => webContents.getAllWebContents().find((w) => w.getURL() === url)?.id,
    host + '/demo'
  )
  assert.ok(guest)
  await app!.evaluate(
    ({ webContents }, id) =>
      webContents
        .fromId(id)!
        .executeJavaScript('document.querySelector("input").value="preserved"'),
    guest
  )
  await page.screenshot({ path: join(run, 'browser.png') })
  await click('新建标签页')
  await guestVisible(false)
  await page.keyboard.press('Escape')
  await guestVisible(true)
  await click('打开工作台设置')
  await guestVisible(false)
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
  await guestVisible(true)
  await click('显示悬浮概览卡')
  await guestVisible(false)
  await click('展开右侧详情边栏')
  await guestVisible(true)
  await click('docs/guide.md')
  const rich = page.getByLabel('Markdown 编辑器')
  await rich.getByRole('heading', { name: 'Notes' }).waitFor()
  await page.getByTitle('向左滑动标签').waitFor()
  const documentPanel = page.locator('aside').filter({ has: rich })
  await documentPanel.screenshot({
    path: join(run, 'document-start.png'),
    animations: 'disabled',
    scale: 'css'
  })
  await click('向左滑动标签')
  await page.getByTitle('向左滑动标签').waitFor({ state: 'detached' })
  await page.getByTitle('向右滑动标签').waitFor()
  const strip = page.getByRole('tablist', { name: '侧边栏标签' })
  await strip.hover()
  await page.mouse.wheel(0, 600)
  await page.getByTitle('向右滑动标签').waitFor({ state: 'detached' })
  assert.equal(await tab('guide.md').getAttribute('aria-selected'), 'true')
  await rich.getByRole('heading', { name: 'Notes' }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' updated')
  await rich.getByRole('heading', { name: 'Notes updated' }).waitFor()
  await rich.getByText('可用', { exact: true }).last().click()
  await page.keyboard.press('End')
  await click('格式工具')
  await click('加粗')
  await page.keyboard.insertText(' OK')
  await rich.locator('strong').filter({ hasText: 'OK' }).waitFor()
  await rich.getByRole('checkbox').last().check()
  await page.screenshot({ path: join(run, 'markdown.png'), scale: 'css' })
  await session('B')
  await click('docs/guide.md')
  await rich.waitFor()
  assert.equal(await rich.getAttribute('contenteditable'), 'false')
  assert.equal(await rich.isEditable(), false)
  assert.equal(await page.getByRole('toolbar', { name: 'Markdown 格式' }).count(), 0)
  await click('关闭 guide.md')
  await tab('guide.md').waitFor({ state: 'detached' })
  await session('A')
  await click('展开右侧详情边栏')
  await rich.getByRole('heading', { name: 'Notes updated' }).waitFor()
  await click('源码')
  await editor().waitFor()
  await editor().locator('.cm-line').first().waitFor()
  assert.match(await sourceText(), /^# Notes updated/)
  await click('预览')
  await rich.getByRole('link', { name: 'next' }).click({ modifiers: ['ControlOrMeta'] })
  await page.getByRole('heading', { name: 'Linked document' }).waitFor()
  await tab('next.md').click({ button: 'middle' })
  await tab('next.md').waitFor({ state: 'detached' })
  assert.equal(await tab('guide.md').getAttribute('aria-selected'), 'true')
  await click('关闭 guide.md')
  await tab('guide.md').waitFor({ state: 'detached' })
  const savedMd = await readFile(join(root, 'docs', 'guide.md'), 'utf8')
  assert.match(savedMd, /^# Notes updated/)
  assert.ok(savedMd.includes('[next](./next.md)'))
  assert.match(savedMd, /\*\*OK\*\*/)
  assert.match(savedMd, /- \[x\] 核对自动保存/)
  manifest.markdown = savedMd
  await click('../outside.txt')
  await editor().waitFor()
  assert.equal(await sourceText(), 'outside')
  await replaceCode('edited outside')
  await click('关闭 outside.txt')
  await tab('outside.txt').waitFor({ state: 'detached' })
  assert.equal(await readFile(join(run, 'outside.txt'), 'utf8'), 'edited outside')
  await tab('sample.txt').click()
  for (const id of ['B', 'C']) {
    await session(id)
    await page.getByTitle('sample.txt:2', { exact: true }).first().click()
    await editor().waitFor()
    assert.equal(await writable(), false)
    await page.getByTitle('关闭只读提示').waitFor()
    if (id === 'B') {
      await page
        .getByRole('status')
        .filter({ hasText: '其他会话' })
        .screenshot({ path: join(run, 'locked.png'), animations: 'disabled' })
      await click('关闭只读提示')
      assert.equal(await writable(), false)
    }
  }
  await session('A')
  await replaceCode('changed')
  await disk('changed')
  await session('B')
  const refresh = page.getByRole('status').getByRole('button', { name: '刷新', exact: true })
  await refresh.waitFor()
  assert.equal(await sourceText(), 'one\ntwo')
  await page.getByTitle('sample.txt:2', { exact: true }).first().waitFor()
  const box = await editor().boundingBox()
  assert.ok(box)
  const toast = await refresh.boundingBox()
  assert.ok(toast && toast.y > box.y + box.height - 100 && toast.y < box.y + box.height)
  await page.screenshot({
    path: join(run, 'preview.png'),
    animations: 'disabled',
    clip: { ...box, y: box.y - 82, height: box.height + 82 }
  })
  await page.screenshot({
    path: join(run, 'notification.png'),
    animations: 'disabled',
    scale: 'css',
    clip: { x: box.x, y: box.y + box.height - 84, width: box.width, height: 84 }
  })
  await refresh.click()
  await refresh.waitFor({ state: 'hidden' })
  assert.deepEqual(await editor().boundingBox(), box)
  manifest.refresh = await sourceText()
  await editor().waitFor()
  assert.equal(await writable(), false)
  await session('A')
  await click('关闭 sample.txt')
  await session('B')
  await page.locator('[aria-label="文件编辑器"][contenteditable="true"]').waitFor()
  assert.equal(await sourceText(), 'changed')
  manifest.owner = 'B'
  await session('C')
  await refresh.waitFor()
  assert.equal(await sourceText(), 'one\ntwo')
  await click('关闭 sample.txt')
  await click('展开右侧详情边栏')
  await page.getByRole('button', { name: '查看 Diff' }).click()
  await page
    .getByRole('button', { name: /sample\.txt/ })
    .filter({ hasText: '??' })
    .click()
  await page.getByText('+changed', { exact: true }).waitFor()
  await page.screenshot({ path: join(run, 'diff.png'), scale: 'css' })
  await click('打开 sample.txt')
  await editor().waitFor()
  assert.equal(await writable(), false)
  await session('A')
  await tab('Sidecar demo').click()
  await guestVisible(true)
  manifest.form = await app!.evaluate(
    ({ webContents }, id) =>
      webContents.fromId(id)!.executeJavaScript('document.querySelector("input").value'),
    guest
  )
  assert.equal(manifest.form, 'preserved')
  await click('关闭 Sidecar demo')
  await guestVisible(false)
  assert.equal(loads, 1)
  manifest.loads = loads
  await page.getByText('Session C', { exact: true }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除会话' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: '删除会话' }).click()
  await page.getByText('Session C', { exact: true }).first().waitFor({ state: 'detached' })
  await tab('repo').waitFor()
  await session('B')
  await writeFile(file, 'agent change')
  await replaceCode('unsaved draft')
  const saveError = page.getByRole('alert')
  await saveError.waitFor()
  await saveError.screenshot({ path: join(run, 'save-error.png'), animations: 'disabled' })
  assert.equal(await readFile(file, 'utf8'), 'agent change')
  assert.equal(await sourceText(), 'unsaved draft')
  await writeFile(file, 'changed')
  await saveError.getByRole('button', { name: '重试保存' }).click()
  await saveError.waitFor({ state: 'detached' })
  await disk('unsaved draft')
  await replaceCode('last change')
  await app!.close()
  app = null
  await disk('last change')
  manifest.saved = await readFile(file, 'utf8')
  await start()
  await session('B')
  await click('展开右侧详情边栏')
  await page.getByRole('button', { name: '打开当前工作区' }).waitFor()
  manifest.restored = await page.getByRole('tab').count()
  assert.equal(manifest.restored, 0)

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
    holdFailure = gate.promise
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
  await checkInteractionRetry(page)
  manifest.interaction = 'failed reply retained and retried'
  await checkRuntimeRestart(page, root)
  manifest.settings = 'workspace skills retained after restart and changing default model'
  await writeFile(join(run, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(manifest)
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: join(run, 'failed.png') })
    console.error((await page.locator('body').innerText()).slice(-520))
  }
  throw error
} finally {
  server.close()
  await (app as ElectronApplication | null)?.close()
}
