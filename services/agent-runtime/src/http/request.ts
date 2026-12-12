import type { Context } from 'hono'
import { InvalidInputError } from '../shared/errors.ts'

function parseJson(raw: string): unknown {
    try {
        return JSON.parse(raw)
    } catch {
        throw new InvalidInputError('Request body must be valid JSON')
    }
}

/** 读取必填 JSON 请求体。 */
export async function readJsonBody(c: Context): Promise<unknown> {
    return parseJson(await c.req.text())
}

/** 读取可选 JSON 请求体（空 body 返回 undefined）。 */
export async function readOptionalJsonBody(c: Context): Promise<unknown | undefined> {
    const raw = (await c.req.text()).trim()
    return raw ? parseJson(raw) : undefined
}

/** 解析可选的非负整数参数（如 after_seq）。 */
export function parseOptionalSeq(raw: string | undefined, name: string): number | undefined {
    const trimmed = raw?.trim()
    if (!trimmed) return undefined
    const parsed = Number.parseInt(trimmed, 10)
    if (!Number.isInteger(parsed) || parsed < 0 || String(parsed) !== trimmed) {
        throw new InvalidInputError(`Invalid ${name} '${raw}': expected a non-negative integer`)
    }
    return parsed
}

/** 解析 [min, max] 区间内的整数参数，缺省时返回 fallback。 */
export function parseIntInRange(
    raw: string | undefined,
    name: string,
    range: { min: number; max: number; fallback: number }
): number {
    if (raw === undefined) return range.fallback
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isInteger(parsed) || parsed < range.min || parsed > range.max) {
        throw new InvalidInputError(
            `${name} must be an integer between ${range.min} and ${range.max}`
        )
    }
    return parsed
}

/** 返回 JSON 对象中调用方显式携带的键（用于区分"省略"与"显式置空"）。 */
export function explicitKeys(raw: unknown): ReadonlySet<string> {
    return new Set(typeof raw === 'object' && raw !== null ? Object.keys(raw) : [])
}
