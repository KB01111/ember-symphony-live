import { isAbsolute } from 'node:path';

import {
  scrubAgentEnv,
  type AgentRunnerLike,
  type AgentRuntimeEvent,
  type EffectiveConfig,
  type RunAttemptInput,
  type RunAttemptOutcome,
} from '@symphony/core';

import { CodexAppServerClient, type CodexLoggerLike } from './codex-client.js';

/**
 * Agent runner backed by the Codex app-server client.
 *
 * The canonical contract is core's `RunAttemptInput` (config is supplied per
 * attempt). The constructor additionally tolerates the host-wiring options
 * the server passes (`workspaceManager`, `logger`, `onEvent`,
 * `configProvider`): workspace creation is the orchestrator's job (the
 * attempt carries `workspacePath`), and `configProvider` is only a fallback
 * when an attempt arrives without a config.
 */

export interface CodexAgentRunnerOptions {
  /** Effective config used when an attempt carries none. */
  config?: EffectiveConfig;
  /** Host wiring (accepted for compatibility; workspace lifecycle is the caller's). */
  workspaceManager?: unknown;
  /** Fallback config source: returns an EffectiveConfig or a `{ config }` snapshot. */
  configProvider?: () => unknown;
  logger?: CodexLoggerLike;
  onEvent?: (event: AgentRuntimeEvent) => void;
  onRuntimeEvent?: (event: AgentRuntimeEvent) => void;
  /** Overrides (mainly for tests). */
  command?: string;
  approvalPolicy?: unknown;
  threadSandbox?: unknown;
  turnSandboxPolicy?: unknown;
  readTimeoutMs?: number;
  turnTimeoutMs?: number;
  maxTurns?: number;
  env?: Record<string, string | undefined>;
  /** Extra secret env names to scrub from the child environment. */
  secretEnvNames?: string[];
  shellPath?: string;
}

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): JsonObject {
  return isRecord(value) ? value : {};
}

/** Core config uses `null` for "unset" pass-through fields (approval/sandbox). */
function orUndefined(value: unknown): unknown {
  return value === null ? undefined : value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface ResolvedSettings {
  command: string;
  approvalPolicy: unknown;
  threadSandbox: unknown;
  turnSandboxPolicy: unknown;
  readTimeoutMs: number | undefined;
  turnTimeoutMs: number | undefined;
  maxTurns: number;
}

function resolveSettings(
  configRecord: JsonObject,
  options: CodexAgentRunnerOptions,
): ResolvedSettings {
  const codex = asRecord(configRecord['codex']);
  const agent = asRecord(configRecord['agent']);

  const commandRaw =
    options.command ??
    (typeof configRecord['codexCommand'] === 'string' && configRecord['codexCommand'].length > 0
      ? (configRecord['codexCommand'] as string)
      : undefined) ??
    (typeof codex['command'] === 'string' && codex['command'].length > 0
      ? (codex['command'] as string)
      : undefined);
  const command = typeof commandRaw === 'string' && commandRaw.trim() !== '' ? commandRaw : 'codex app-server';

  const maxTurnsRaw =
    options.maxTurns ??
    (typeof configRecord['maxTurns'] === 'number' ? configRecord['maxTurns'] : undefined) ??
    (typeof agent['maxTurns'] === 'number' ? (agent['maxTurns'] as number) : undefined) ??
    (typeof agent['max_turns'] === 'number' ? (agent['max_turns'] as number) : undefined);
  const maxTurns =
    typeof maxTurnsRaw === 'number' && Number.isFinite(maxTurnsRaw) && maxTurnsRaw >= 1
      ? Math.floor(maxTurnsRaw)
      : 20;

  const readTimeoutRaw =
    options.readTimeoutMs ??
    (typeof configRecord['codexReadTimeoutMs'] === 'number'
      ? configRecord['codexReadTimeoutMs']
      : undefined) ??
    (typeof codex['readTimeoutMs'] === 'number' ? codex['readTimeoutMs'] : undefined) ??
    (typeof codex['read_timeout_ms'] === 'number' ? codex['read_timeout_ms'] : undefined);

  const turnTimeoutRaw =
    options.turnTimeoutMs ??
    (typeof configRecord['codexTurnTimeoutMs'] === 'number'
      ? configRecord['codexTurnTimeoutMs']
      : undefined) ??
    (typeof codex['turnTimeoutMs'] === 'number' ? codex['turnTimeoutMs'] : undefined) ??
    (typeof codex['turn_timeout_ms'] === 'number' ? codex['turn_timeout_ms'] : undefined);

  return {
    command,
    approvalPolicy:
      options.approvalPolicy !== undefined
        ? options.approvalPolicy
        : orUndefined(configRecord['codexApprovalPolicy'] ?? codex['approvalPolicy'] ?? codex['approval_policy']),
    threadSandbox:
      options.threadSandbox !== undefined
        ? options.threadSandbox
        : orUndefined(
            configRecord['codexThreadSandbox'] ??
              codex['threadSandbox'] ??
              codex['thread_sandbox'] ??
              codex['sandbox'],
          ),
    turnSandboxPolicy:
      options.turnSandboxPolicy !== undefined
        ? options.turnSandboxPolicy
        : orUndefined(
            configRecord['codexTurnSandboxPolicy'] ??
              codex['turnSandboxPolicy'] ??
              codex['turn_sandbox_policy'] ??
              codex['sandboxPolicy'],
          ),
    readTimeoutMs: typeof readTimeoutRaw === 'number' && readTimeoutRaw > 0 ? readTimeoutRaw : undefined,
    turnTimeoutMs: typeof turnTimeoutRaw === 'number' ? turnTimeoutRaw : undefined,
    maxTurns,
  };
}

function looksLikeEffectiveConfig(value: JsonObject): boolean {
  return (
    'codexCommand' in value ||
    'codexApprovalPolicy' in value ||
    'codexThreadSandbox' in value ||
    'codexTurnSandboxPolicy' in value ||
    'trackerKind' in value ||
    'workspaceRoot' in value ||
    ('maxTurns' in value && !('command' in value) && !('configProvider' in value))
  );
}

export class CodexAgentRunner implements AgentRunnerLike {
  private readonly constructorConfig: JsonObject;
  private readonly options: CodexAgentRunnerOptions;

  constructor(configOrOptions?: EffectiveConfig | CodexAgentRunnerOptions) {
    const raw = asRecord(configOrOptions ?? {});
    if (!('config' in raw) && !('configProvider' in raw) && looksLikeEffectiveConfig(raw)) {
      this.constructorConfig = raw;
      this.options = {};
    } else {
      this.options = (configOrOptions ?? {}) as CodexAgentRunnerOptions;
      this.constructorConfig = isRecord(this.options.config) ? asRecord(this.options.config) : {};
    }
  }

  async runAttempt(input: RunAttemptInput): Promise<RunAttemptOutcome> {
    const inputRecord = asRecord(input);
    const configRecord = this.resolveConfigRecord(input);

    const settings = resolveSettings(configRecord, this.options);
    const workspacePath =
      typeof input?.workspacePath === 'string' && input.workspacePath.length > 0
        ? input.workspacePath
        : typeof inputRecord['workspacePath'] === 'string'
          ? (inputRecord['workspacePath'] as string)
          : undefined;
    const prompt = typeof input?.prompt === 'string' ? input.prompt : '';
    const continuationPrompt =
      typeof input?.continuationPrompt === 'string' && input.continuationPrompt.length > 0
        ? input.continuationPrompt
        : 'Continue working on the issue.';
    const issueRecord = asRecord(inputRecord['issue']);
    const identifier =
      (typeof input?.issue?.identifier === 'string' && input.issue.identifier) ||
      (typeof issueRecord['identifier'] === 'string' ? (issueRecord['identifier'] as string) : undefined);
    const issueTitle =
      (typeof input?.issue?.title === 'string' && input.issue.title) ||
      (typeof issueRecord['title'] === 'string' ? (issueRecord['title'] as string) : undefined);
    // TurnStartParams has no title field in the targeted schema, so this is
    // passed to the client for compatibility but deliberately not sent.
    const turnTitle = identifier && issueTitle ? `${identifier}: ${issueTitle}` : undefined;

    const signal: AbortSignal | undefined =
      input?.signal ?? (inputRecord['signal'] as AbortSignal | undefined);
    const shouldContinue: (() => Promise<boolean>) | undefined =
      typeof input?.shouldContinue === 'function'
        ? input.shouldContinue
        : typeof inputRecord['shouldContinue'] === 'function'
          ? (inputRecord['shouldContinue'] as () => Promise<boolean>)
          : undefined;
    const onEventCallback =
      (typeof input?.onEvent === 'function' ? input.onEvent : undefined) ??
      this.options.onEvent ??
      this.options.onRuntimeEvent;

    const emit = (eventName: string, fields: Record<string, unknown>) => {
      const event = {
        event: eventName,
        type: eventName,
        timestamp: new Date().toISOString(),
        ...fields,
      } as unknown as AgentRuntimeEvent;
      try {
        onEventCallback?.(event);
      } catch {
        // Observer failures must not fail the run.
      }
    };

    let client: CodexAppServerClient | undefined;
    let threadId: string | undefined;
    let lastTurnId: string | undefined;
    let turnCount = 0;
    let aborted = false;
    let startupComplete = false;
    const onAbort = () => {
      aborted = true;
      void client?.close().catch(() => undefined);
    };

    try {
      // Invariant: the agent runs only in the per-issue workspace path, which
      // the caller guarantees (orchestrator/workspaces). Assert it is set and
      // absolute; containment in the workspace root is the caller's check.
      if (!workspacePath) {
        throw new Error('invalid_workspace_cwd: run attempt is missing its workspace path');
      }
      if (!isAbsolute(workspacePath)) {
        throw new Error(
          `invalid_workspace_cwd: workspace path must be absolute, got ${workspacePath}`,
        );
      }
      if (signal?.aborted) {
        aborted = true;
        throw new Error('aborted');
      }

      const env: Record<string, string | undefined> =
        this.options.env ?? scrubAgentEnv(process.env, this.options.secretEnvNames ?? []);

      client = new CodexAppServerClient({
        command: settings.command,
        cwd: workspacePath,
        env,
        approvalPolicy: settings.approvalPolicy,
        threadSandbox: settings.threadSandbox,
        turnSandboxPolicy: settings.turnSandboxPolicy,
        readTimeoutMs: settings.readTimeoutMs,
        turnTimeoutMs: settings.turnTimeoutMs,
        shellPath: this.options.shellPath,
        logger: this.options.logger,
        onEvent: (event) => {
          // The client reports turn_completed/turn_failed from the raw
          // notification; the runner emits the authoritative versions below
          // (after startTurn settles), so drop the client's duplicates.
          const name = (event as unknown as JsonObject)['event'];
          if (name === 'turn_completed' || name === 'turn_failed') return;
          try {
            onEventCallback?.(event);
          } catch {
            // ignore observer failures
          }
        },
      });

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      await client.start();
      threadId = await client.startThread();
      startupComplete = true;

      emit('session_started', {
        threadId,
        pid: client.pid,
        codexAppServerPid: client.pid,
        codex_app_server_pid: client.pid,
      });

      for (;;) {
        if (aborted || signal?.aborted) {
          aborted = true;
          throw new Error('aborted');
        }
        if (turnCount >= settings.maxTurns) break;

        const text = turnCount === 0 ? prompt : continuationPrompt;
        const result = await client.startTurn(text, turnCount === 0 ? turnTitle : undefined);
        lastTurnId = result.turnId;
        turnCount += 1;

        emit('turn_completed', {
          threadId,
          turnId: lastTurnId,
          sessionId: `${threadId}-${lastTurnId}`,
          pid: client.pid,
          codexAppServerPid: client.pid,
          codex_app_server_pid: client.pid,
        });

        if (turnCount >= settings.maxTurns) break;

        const cont = shouldContinue ? Boolean(await shouldContinue()) : false;
        if (aborted || signal?.aborted) {
          aborted = true;
          throw new Error('aborted');
        }
        if (!cont) break;
      }

      const outcome: JsonObject = {
        status: 'succeeded',
        threadId,
        turnId: lastTurnId,
        turnCount,
      };
      if (threadId && lastTurnId) outcome['sessionId'] = `${threadId}-${lastTurnId}`;
      return outcome as unknown as RunAttemptOutcome;
    } catch (error) {
      const message = errorMessage(error);
      const sessionId = threadId && lastTurnId ? `${threadId}-${lastTurnId}` : threadId;
      const pid = client?.pid;
      if (!startupComplete) {
        emit('startup_failed', {
          threadId,
          sessionId,
          pid,
          codexAppServerPid: pid,
          codex_app_server_pid: pid,
          message,
          error: message,
        });
      }
      emit('turn_failed', {
        threadId,
        turnId: lastTurnId,
        sessionId,
        pid,
        codexAppServerPid: pid,
        codex_app_server_pid: pid,
        message,
        error: message,
      });
      const outcome: JsonObject = { status: 'failed', error: message };
      if (threadId) outcome['threadId'] = threadId;
      if (lastTurnId) outcome['turnId'] = lastTurnId;
      if (sessionId) outcome['sessionId'] = sessionId;
      return outcome as unknown as RunAttemptOutcome;
    } finally {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      if (client) {
        try {
          await client.close();
        } catch {
          // best-effort
        }
      }
    }
  }

  private resolveConfigRecord(input: RunAttemptInput): JsonObject {
    const fromInput = asRecord((input as unknown as JsonObject)?.['config']);
    if (Object.keys(fromInput).length > 0) return fromInput;
    if (Object.keys(this.constructorConfig).length > 0) return this.constructorConfig;
    const provider = this.options.configProvider;
    if (typeof provider === 'function') {
      try {
        const provided = asRecord(provider());
        const nested = asRecord(provided['config']);
        return Object.keys(nested).length > 0 ? nested : provided;
      } catch {
        return {};
      }
    }
    return {};
  }
}
