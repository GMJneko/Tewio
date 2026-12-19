import type { Context } from 'hono'
import { InvalidInputError } from '../shared/errors.ts'

/** Hono 5 将 JSON 解析为 unknown，具体结构交给各路由的协议 Schema 校验。 */
export async function readJsonBody(c: Context): Promise<unknown> {
    try {
        return await c.req.json()
    } catch (cause) {
        if (!(cause instanceof SyntaxError)) throw cause
        throw new InvalidInputError('Request body must be valid JSON', 'invalid_input', { cause })
    }
}

/** 可选请求体允许空白，json() 复用 Hono 已缓存的文本。 */
export async function readOptionalJsonBody(c: Context): Promise<unknown> {
    return (await c.req.text()).trim() ? readJsonBody(c) : undefined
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
