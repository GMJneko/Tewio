import assert from 'node:assert/strict'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import type { Page } from 'playwright-core'

/** 用真实 Sidecar 测试本地进程的环境与项目目录，再管理有认证和动态工具列表的 HTTP 服务。 */
export async function checkMcp(page: Page, run: string, workspace: string): Promise<void> {
  let tool = 'lookup'
  let connects = 0
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end()
    let body = ''
    for await (const chunk of req) body += chunk
    const { id, method, params } = JSON.parse(body)
    if (method === 'initialize') connects++
    if (req.headers['x-api-key'] !== 'correct') return res.writeHead(401).end()
    if (id === undefined) return res.writeHead(202).end()
    const result =
      method === 'initialize'
        ? {
            protocolVersion: params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'docs', version: '1' }
          }
        : { tools: [{ name: tool, description: '查找项目文档', inputSchema: { type: 'object' } }] }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const addr = server.address()
    assert.ok(addr && typeof addr === 'object')
    const dialog = page.getByRole('dialog')
    const row = page.getByRole('article').filter({ hasText: 'project-docs' })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const submit = async (): Promise<void> => {
      await dialog.getByRole('button', { name: '保存', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    await button('添加 MCP').click()
    await dialog.getByLabel('服务名称').fill('project-docs')
    await dialog.getByLabel('启动命令').fill('node')
    await dialog.getByLabel('参数').fill('tools/docs-server.js')
    await button('指定项目').click()
    await dialog.getByRole('button', { name: '选择项目' }).click()
    await page.getByRole('menuitemcheckbox').filter({ hasText: workspace }).click()
    await page.keyboard.press('Escape')
    await dialog.screenshot({
      path: join(run, 'mcp-local.png'),
      scale: 'css',
      animations: 'disabled'
    })
    const script = join(run, 'stdio.cjs')
    await writeFile(
      script,
      `
      if (process.env.RUNTIME_AUTH_TOKEN || process.env.TEST_API_KEY !== 'local-key' ||
          !require('node:fs').existsSync('sample.txt')) process.exit(1)
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const {id,method,params} = JSON.parse(line)
        if (method === 'initialize') console.log(JSON.stringify({
          jsonrpc: '2.0', id, result: {protocolVersion:params.protocolVersion,
              capabilities:{},serverInfo:{name:'local',version:'1'}}
        }))
      })
    `
    )
    await dialog.getByLabel('启动命令').fill(process.execPath)
    await dialog.getByLabel('参数').fill(script)
    await dialog.getByText('工作目录与环境变量').click()
    await button('添加环境变量').click()
    await dialog.getByLabel('环境变量名称').fill('TEST_API_KEY')
    await dialog.getByLabel('环境变量值').fill('local-key')
    await button('测试连接').click()
    await dialog.getByText('已连接，未发现工具').waitFor()
    await button('远程 HTTP').click()
    await dialog.getByLabel('服务地址').fill(`http://127.0.0.1:${addr.port}/mcp`)
    await button('添加请求头').click()
    await dialog.getByLabel('请求头名称').fill('X-API-Key')
    const value = dialog.getByLabel('请求头值')
    await value.fill('incorrect')
    await button('测试连接').click()
    await dialog.getByText(/认证失败/).waitFor()
    await submit()
    await row.getByText('未测试').waitFor()
    assert.equal(connects, 1)
    await button('编辑 project-docs').click()
    assert.equal(await value.inputValue(), '')
    await value.fill('correct')
    await button('测试连接').click()
    await dialog.getByText(/已连接/).waitFor()
    await dialog.screenshot({
      path: join(run, 'mcp-http.png'),
      scale: 'css',
      animations: 'disabled'
    })
    await submit()
    await row.getByText('未测试').waitFor()
    assert.equal(connects, 2)
    await button('编辑 project-docs').click()
    await dialog.getByLabel('服务地址').fill(`http://127.0.0.1:${addr.port}/other`)
    await button('测试连接').click()
    await dialog
      .getByRole('alert')
      .getByText(/重新填写凭据/)
      .waitFor()
    assert.equal(connects, 2)
    await value.fill('discard')
    await button('取消').click()
    await row.getByRole('button', { name: '测试连接' }).click()
    await row.getByText(/1 个工具/).click()
    await row.getByText('lookup', { exact: true }).waitFor()
    await row.getByText('查找项目文档').waitFor()
    assert.equal(await row.getByRole('switch').count(), 1)
    await page.screenshot({ path: join(run, 'mcp.png'), scale: 'css' })
    await button('插件').click()
    await row.waitFor({ state: 'detached' })
    tool = 'read_doc'
    await button('MCP').click()
    await row.getByText(/1 个工具/).click()
    await row.getByText('lookup', { exact: true }).waitFor()
    assert.equal(connects, 3)
    await row.getByRole('button', { name: '刷新工具' }).click()
    await row.getByText(/1 个工具/).click()
    await row.getByText('read_doc', { exact: true }).waitFor()
    assert.equal(await row.getByText('lookup', { exact: true }).count(), 0)
    await row.getByRole('switch').click()
    await row.getByText('已停用').waitFor()
    await row.getByText('未测试').waitFor()
    await row.getByRole('switch').click()
    await row.getByText('已启用').waitFor()
    await button('删除 project-docs').click()
    await page.getByRole('alertdialog').getByRole('button', { name: '删除服务' }).click()
    await row.waitFor({ state: 'detached' })
    assert.equal(connects, 4)
  } finally {
    server.close()
  }
}
