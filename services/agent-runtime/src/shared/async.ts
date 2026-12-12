export function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms))
}

/**
 * 串行执行队列：同一实例上的任务按提交顺序依次执行，前一个失败不影响后续任务。
 * 用于让 ~/.tewio 下多个配置文件的 写入-等待-回滚 流程互不覆盖。
 */
export class SerialLock {
    private tail: Promise<unknown> = Promise.resolve()

    public run<T>(fn: () => T | Promise<T>): Promise<T> {
        const task = async () => fn()
        const result = this.tail.then(task, task)
        this.tail = result.catch(() => undefined)
        return result
    }
}
