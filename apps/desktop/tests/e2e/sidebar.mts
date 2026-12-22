import { checkInteractionRetry, checkRuntimeRestart } from './recovery.mts'
/** Exercise built Electron, its managed sidecar, real Git and the local file bridge. */
import { _electron, type Page, type Locator, type ElectronApplication } from 'playwright-core'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, rename, rmdir, writeFile, symlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { checkToasts } from './toasts.mts'
import { checkNotifications } from './notifications.mts'
import { checkMcp } from './mcp.mts'
import { checkPromptSubmission } from './prompts.mts'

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
      const promptTokens = body.includes('仅在侧聊中追问') ? 63_040 : 40_000
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end(
        'data: ' +
          JSON.stringify({
            choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: body.includes('检查示例文件')
              ? {
                  prompt_tokens: promptTokens,
                  completion_tokens: 960,
                  total_tokens: promptTokens + 960,
                  prompt_tokens_details: { cached_tokens: 30_000, cache_write_tokens: 1000 },
                  completion_tokens_details: { reasoning_tokens: 768 }
                }
              : undefined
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
          models: [
            { id: 'test-model', name: 'DeepSeek V4.1 Flash', context_limit: 128_000 },
            { id: 'test-small', name: 'Small window', context_limit: 51_200 }
          ]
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
    const visible = await app!.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      if (!window) throw Error('Missing workbench window')
      return window.contentView.children.some(
        (v) => v.getVisible() && 'webContents' in v && v.webContents !== window.webContents
      )
    })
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
/** Inspect the first frame, before an ordinary locator wait could hide a short fade. */
async function switchImmediately(trigger: Locator, region: string): Promise<void> {
  const fades = await trigger.evaluate(async (button, selector) => {
    const surface = document.querySelector(selector)
    if (!surface) throw Error('Missing switch region ' + selector)
    if (!(button instanceof HTMLElement)) throw Error('Missing navigation button')
    button.click()
    await new Promise<number>((resolve) => requestAnimationFrame(resolve))
    return document.getAnimations().filter(({ effect }) => {
      if (!(effect instanceof KeyframeEffect) || !effect.target) return false
      const selecting = effect.target.contains(button)
      if (!selecting && !surface.contains(effect.target)) return false
      return effect
        .getKeyframes()
        .some((frame) => 'opacity' in frame || (selecting && 'backgroundColor' in frame))
    }).length
  }, region)
  assert.equal(fades, 0, 'Unexpected fade switching ' + region)
}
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
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await switchImmediately(page.getByRole('button', { name: 'MCP', exact: true }), 'main')
  await page.getByRole('heading', { name: 'MCP 服务', exact: true }).waitFor()
  await checkMcp(page, run, root)
  manifest.mcp = 'manual discovery, project scope, credentials, edit, toggle and delete'
  await session('A')
  const moved = join(run, 'moved')
  const changes = page.getByRole('button', { name: /^变更/ })
  const openLocation = page.getByRole('button', { name: '打开位置' })
  const refreshGit = page.getByRole('button', { name: '刷新 Git 状态' })
  await refreshGit.waitFor()
  await rename(root, moved)
  await refreshGit.click()
  await changes.getByText('项目目录不存在').waitFor()
  assert.ok(await changes.isDisabled())
  assert.ok(await openLocation.isDisabled())
  assert.equal(await page.getByRole('alert').count(), 0)
  await page.screenshot({ path: join(run, 'missing-project.png'), scale: 'css' })
  await mkdir(root)
  await refreshGit.click()
  await changes.getByText('非 Git 仓库').waitFor()
  assert.ok(await openLocation.isEnabled())
  await rmdir(root)
  await refreshGit.click()
  await changes.getByText('项目目录不存在').waitFor()
  await rename(moved, root)
  await refreshGit.click()
  await page.getByRole('button', { name: /^变更/, disabled: false }).waitFor()
  assert.ok(await openLocation.isEnabled())
  manifest.workspace = 'rename, non-repository, removal and restoration'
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
  await switchImmediately(tab('repo'), 'aside:has([role="tablist"])')
  await page.getByTitle('sample.txt', { exact: true }).waitFor()
  await tab('sample.txt').click()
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
  const settings = page.getByRole('dialog')
  await settings.evaluate((el) =>
    Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined)
  )
  await switchImmediately(settings.getByRole('button', { name: '通用与工作区' }), '[role="dialog"]')
  await settings.getByRole('heading', { name: '通用与工作区' }).waitFor()
  await settings.getByRole('button', { name: /模型与供应商/ }).click()
  manifest.navigation = 'instant pages, settings and sidebar tabs'
  await checkToasts(page, run, manifest)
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

  await checkNotifications(page, run, manifest, requestId, (pending) => {
    holdFailure = pending
  })
  await checkPromptSubmission(page, run, manifest)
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
