import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import type {
    LocalSettingsResponse,
    ParsedStartSessionRequest,
    RuntimeMode,
    SessionSummary
} from '@tewio/protocol'
import { compactRequest } from '../../engine/pi/commands.ts'
import { InvalidInputError, StateConflictError } from '../../shared/errors.ts'

function resolveWorkspaceDir(
    sessionId: string,
    existing: SessionSummary | null,
    requested: string | null
): string {
    let workspaceDir: string
    if (existing) {
        workspaceDir = resolve(existing.workspace_dir)
        if (requested && resolve(requested) !== workspaceDir) {
            throw new StateConflictError(
                `Session '${sessionId}' is bound to workspace '${workspaceDir}' and cannot switch to '${resolve(requested)}'`
            )
        }
    } else {
        if (!requested) {
            throw new InvalidInputError(
                `workspace_dir is required when creating new session '${sessionId}'`
            )
        }
        workspaceDir = resolve(requested)
    }
    if (!statSync(workspaceDir, { throwIfNoEntry: false })?.isDirectory()) {
        throw new InvalidInputError(`Workspace directory does not exist: ${workspaceDir}`)
    }
    return workspaceDir
}

/** 为本轮确定工作目录、模型和技能配置。续聊不能切换工作目录，云端必须显式指定端点。 */
export function resolveExecutionConfig(
    sessionId: string,
    existing: SessionSummary | null,
    request: ParsedStartSessionRequest,
    mode: RuntimeMode,
    settings: LocalSettingsResponse
) {
    const workspaceDir = resolveWorkspaceDir(sessionId, existing, request.workspace_dir)
    if (mode === 'cloud') {
        if (request.model) {
            throw new InvalidInputError(
                'Named local models are not supported in cloud mode; pass endpoint explicitly'
            )
        }
        if (!request.endpoint)
            throw new InvalidInputError('Cloud mode requires an explicit model endpoint')
    }
    if (!existing && compactRequest(request.prompt)) {
        throw new InvalidInputError('新会话没有可压缩的历史消息')
    }
    const model = request.endpoint ? null : (request.model ?? settings.default_model)
    return {
        workspaceDir,
        modelRef: model ? { providerId: model.provider_id, modelId: model.model_id } : null,
        endpoint: request.endpoint,
        thinkingLevel: request.thinking_level,
        configuredSkills: request.skills ?? settings.skills
    }
}
