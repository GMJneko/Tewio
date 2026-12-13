/**
 * 运行时领域错误：只表达"哪类失败"，不携带任何传输层语义；
 * HTTP 状态码映射由 `http/middleware.ts` 统一负责。
 */
export type RuntimeErrorKind = 'invalid_input' | 'not_found' | 'state_conflict'

export abstract class RuntimeError extends Error {
    public abstract readonly kind: RuntimeErrorKind
    public readonly code: string

    protected constructor(code: string, message: string, options?: ErrorOptions) {
        super(message, options)
        this.name = new.target.name
        this.code = code
    }
}

export class InvalidInputError extends RuntimeError {
    public readonly kind = 'invalid_input'

    constructor(message: string, code = 'invalid_input', options?: ErrorOptions) {
        super(code, message, options)
    }
}

export class NotFoundError extends RuntimeError {
    public readonly kind = 'not_found'

    constructor(message: string, code = 'not_found') {
        super(code, message)
    }
}

export class StateConflictError extends RuntimeError {
    public readonly kind = 'state_conflict'

    constructor(message: string, code = 'state_conflict') {
        super(code, message)
    }
}
