import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    unlinkSync,
    writeFileSync
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { InvalidInputError } from '../shared/errors.ts'

const IS_POSIX = process.platform !== 'win32'

/** 读取 JSON 文件；不存在时返回 undefined，解析失败抛 InvalidInputError。 */
export function readJsonFile(target: string): unknown {
    if (!existsSync(target)) return undefined
    try {
        return JSON.parse(readFileSync(target, 'utf-8'))
    } catch (err) {
        throw new InvalidInputError(
            `Invalid JSON in ${target}: ${err instanceof Error ? err.message : String(err)}`
        )
    }
}

/**
 * 原子写入 JSON 文件：先写同目录临时文件再 rename（避免中断损坏）。
 * 非 Windows 下目录设为 0700、文件设为 0600。
 */
export function writeJsonFileAtomic(target: string, value: unknown): void {
    const dir = dirname(target)
    mkdirSync(dir, { recursive: true })
    if (IS_POSIX) {
        try {
            chmodSync(dir, 0o700)
        } catch {
            // Ignore chmod failures on restricted filesystems
        }
    }

    const tmpFile = join(dir, `.${basename(target)}-${randomBytes(6).toString('hex')}.tmp`)
    try {
        writeFileSync(tmpFile, `${JSON.stringify(value, null, 2)}\n`, {
            encoding: 'utf-8',
            mode: 0o600
        })
        if (IS_POSIX) chmodSync(tmpFile, 0o600)
        renameSync(tmpFile, target)
    } catch (err) {
        try {
            unlinkSync(tmpFile)
        } catch {
            // Ignore cleanup errors
        }
        throw err
    }
}
