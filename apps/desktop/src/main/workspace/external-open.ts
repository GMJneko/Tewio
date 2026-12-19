/** 按平台从固定列表选择外部应用。 */
import { shell } from 'electron'
import { EXTERNAL_APPS, type ExternalAppKind } from '@shared/ipc-contracts'
import { workspaceRoot } from './path-guard'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const execFileAsync = promisify(execFile)
export async function openInExternalApp(
  workspaceDir: string,
  target: ExternalAppKind
): Promise<void> {
  const root = workspaceRoot(workspaceDir)
  if (!EXTERNAL_APPS.includes(target)) throw Error('无效的外部应用')
  if (target === 'finder') {
    const error = await shell.openPath(root)
    if (error) throw Error(error)
    return
  }

  if (process.platform === 'darwin') {
    const appNameMap: Record<Exclude<ExternalAppKind, 'finder'>, string> = {
      terminal: 'Terminal',
      vscode: 'Visual Studio Code',
      cursor: 'Cursor',
      idea: 'IntelliJ IDEA'
    }
    await execFileAsync('open', ['-a', appNameMap[target], root])
    return
  }

  const cliMap: Record<Exclude<ExternalAppKind, 'finder'>, string> = {
    terminal: process.platform === 'win32' ? 'cmd' : 'x-terminal-emulator',
    vscode: 'code',
    cursor: 'cursor',
    idea: 'idea'
  }
  await execFileAsync(cliMap[target], [root])
}
