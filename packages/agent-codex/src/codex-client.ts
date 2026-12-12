import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';

import type { AgentRuntimeEvent } from '@symphony/core';

/**
 * Codex app-server client (JSON-RPC 2.0, one JSON message per line over stdio).
 *
 * Wire shapes follow the locally generated Codex schema
 * (`codex app-server generate-json-schema` output):
 * - `initialize` params: `{ clientInfo: { name, version }, capabilities? }`
 *   (v1/InitializeParams.json; only `clientInfo` is required). We send
 *   `capabilities: { experimentalApi: true }` and then the `initialized`
 *   notification (the only method in ClientNotification.json, no params).
 * - `thread/start` params: `{ cwd?, approvalPolicy?, sandbox? }`
 *   (v2/ThreadStartParams.json). `threadSandbox` maps to `sandbox`
 *   (SandboxMode enum); `turnSandboxPolicy` is a turn-level field only.
 * - `turn/start` params: `{ threadId, input, cwd?, sandboxPolicy?,
 *   approvalPolicy? }` (v2/TurnStartParams.json). There is NO `title` field
 *   in the targeted schema, so a turn title is not sent (and the
 *   `<identifier>: <title>` metadata is not prefixed into the prompt).
 * - Approval server requests (`item/commandExecution/requestApproval`,
 *   `item/fileChange/requestApproval`) are answered with
 *   `{ decision: 'accept' }` (both response schemas use a `decision` field
 *   whose string enum includes `"accept"`).
 * - Dynamic tool calls (`item/tool/call`) are answered with
 *   `{ success: false, contentItems: [{ type: 'inputText', text }] }`
 *   (DynamicToolCallResponse.json).
 */

export type CodexLoggerLike =
  | ((...args: unknown[]) => void)
  | {
      info?: (...args: unknown[]) => void;
      warn?: (...args: unknown[]) => void;
      error?: (...args: unknown[]) => void;
      debug?: (...args: unknown[]) => void;
    }
  | undefined;

export interface CodexAppServerClientOptions {
  /** Shell command run via `bash -lc` (default responsibilities: caller). */
  command: string;
  /** Process cwd. Invariant: must be the per-issue workspace path (absolute). */
  cwd: string;
  /** Optional workspace root; when set, cwd must stay inside it. */
  workspaceRoot?: string;
  env?: Record<string, string | undefined>;
  /** Codex AskForApproval value, passed through to thread/start & turn/start. */
  approvalPolicy?: unknown;
  /** Codex SandboxMode value, sent as `sandbox` on thread/start. */
  threadSandbox?: unknown;
  /** Alias for threadSandbox. */
  sandbox?: unknown;
  /** Codex SandboxPolicy value, sent as `sandboxPolicy` on turn/start. */
  turnSandboxPolicy?: unknown;
  /** Alias for turnSandboxPolicy. */
  sandboxPolicy?: unknown;
  /** Per-request timeout during startup/sync requests. Default 5000. */
  readTimeoutMs?: number;
  /**
   * Maximum silence interval while a turn stream is active; each incoming
   * line resets it. Default 3600000 (1 hour). `<= 0` disables the timer.
   */
  turnTimeoutMs?: number;
  /** Runtime event callback (primary name). */
  onEvent?: (event: AgentRuntimeEvent) => void;
  /** Alias for onEvent. */
  onRuntimeEvent?: (event: AgentRuntimeEvent) => void;
  /** Alias for onEvent. */
  emit?: (event: AgentRuntimeEvent) => void;
  logger?: CodexLoggerLike;
  /** Explicit bash executable (mainly for Windows Git Bash discovery overrides). */
  shellPath?: string;
  bashPath?: string;
  clientName?: string;
  clientVersion?: string;
}

export interface TurnExecutionResult {
  threadId: string;
  turnId: string;
  sessionId: string;
  status: 'completed';
}

const MAX_LINE_BYTES = 10 * 1024 * 1024;
const DEFAULT_READ_TIMEOUT_MS = 5000;
const DEFAULT_TURN_TIMEOUT_MS = 3600000;
const STDERR_TRUNCATE = 2000;
const RAW_TRUNCATE = 2000;

type JsonObject = Record<string, unknown>;

interface PendingRequest {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
}

interface ActiveTurn {
  threadId: string;
  turnId: string | undefined;
  promise: Promise<TurnExecutionResult>;
  resolve: (value: TurnExecutionResult) => void;
  reject: (error: Error) => void;
  silenceTimer: ReturnType<typeof setTimeout> | undefined;
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): JsonObject {
  return isRecord(value) ? value : {};
}

function stringProp(obj: JsonObject, key: string): string | undefined {
  const value = obj[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…[truncated]` : text;
}

function sessionIdOf(threadId: string | undefined, turnId: string | undefined): string | undefined {
  if (threadId && turnId) return `${threadId}-${turnId}`;
  return threadId ?? turnId;
}

/**
 * Resolve the bash executable to drive `bash -lc <command>`.
 * On POSIX this is plain `bash`. On Windows, `bash` on PATH is usually WSL,
 * which cannot run sibling Windows binaries/paths reliably, so prefer Git
 * Bash when it exists and fall back to `bash`.
 */
export function resolveBashExecutable(explicit?: string): string {
  if (explicit) return explicit;
  if (process.platform !== 'win32') return 'bash';
  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
  ];
  const localAppData = process.env['LOCALAPPDATA'];
  if (localAppData) {
    candidates.push(`${localAppData}\\Programs\\Git\\bin\\bash.exe`);
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return 'bash';
}

export class CodexAppServerClient {
  readonly command: string;
  readonly cwd: string;

  private readonly options: CodexAppServerClientOptions;
  private readonly env: Record<string, string | undefined> | undefined;
  private readonly readTimeoutMs: number;
  private readonly turnTimeoutMs: number;
  private readonly onEventCallback: ((event: AgentRuntimeEvent) => void) | undefined;

  private child: ChildProcess | undefined;
  private buffer = '';
  private nextId = 1;
  private pending = new Map<string | number, PendingRequest>();
  private activeTurn: ActiveTurn | undefined;
  private startedThreadId: string | undefined;
  private spawnError: Error | undefined;
  private exitCode: number | null | undefined;
  private exitSignal: NodeJS.Signals | null | undefined;
  private started = false;
  private closing: Promise<void> | undefined;

  constructor(options: CodexAppServerClientOptions) {
    this.options = options;
    this.command = options.command;
    this.cwd = options.cwd;
    // Invariant: cwd must be set (the caller guarantees it equals the
    // per-issue workspace path; we only have the path itself here).
    if (!this.cwd) {
      throw new Error('invalid_workspace_cwd: cwd is required (must equal the workspace path)');
    }
    this.env = options.env;
    this.readTimeoutMs =
      options.readTimeoutMs !== undefined && options.readTimeoutMs > 0
        ? options.readTimeoutMs
        : DEFAULT_READ_TIMEOUT_MS;
    this.turnTimeoutMs =
      options.turnTimeoutMs !== undefined ? options.turnTimeoutMs : DEFAULT_TURN_TIMEOUT_MS;
    this.onEventCallback = options.onEvent ?? options.onRuntimeEvent ?? options.emit;
  }

  get threadId(): string | undefined {
    return this.startedThreadId;
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  getThreadId(): string | undefined {
    return this.startedThreadId;
  }

  get currentTurnId(): string | undefined {
    return this.activeTurn?.turnId;
  }

  /** Spawn the app-server, run `initialize`, then notify `initialized`. */
  async start(): Promise<void> {
    if (this.started) return;
    if (!this.cwd || !isAbsolute(this.cwd)) {
      throw new Error(
        `invalid_workspace_cwd: cwd must be a non-empty absolute workspace path, got ${JSON.stringify(this.cwd)}`,
      );
    }
    if (this.options.workspaceRoot) {
      const rel = relative(this.options.workspaceRoot, this.cwd);
      if (rel.startsWith('..') || isAbsolute(rel)) {
        throw new Error(
          `invalid_workspace_cwd: cwd ${this.cwd} is outside workspace root ${this.options.workspaceRoot}`,
        );
      }
    }
    if (!this.command) {
      throw new Error('codex_not_found: codex command is empty');
    }

    const bash = resolveBashExecutable(this.options.shellPath ?? this.options.bashPath);
    const child = spawn(bash, ['-lc', this.command], {
      cwd: this.cwd,
      env: this.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    this.child = child;

    child.stdout?.on('data', (chunk: Buffer) => this.onStdoutData(chunk));
    child.stderr?.on('data', (chunk: Buffer) => this.logStderr(chunk.toString('utf8')));
    child.on('error', (error) => {
      this.spawnError = error instanceof Error ? error : new Error(String(error));
      this.failAllPending(this.spawnError);
      this.failActiveTurn(this.spawnError);
    });
    child.on('exit', (code, signal) => {
      this.exitCode = code;
      this.exitSignal = signal;
      const error = new Error(
        `codex process exited (code=${code ?? 'null'} signal=${signal ?? 'null'})`,
      );
      this.failAllPending(error);
      this.failActiveTurn(error);
    });
    child.stdin?.on('error', () => {
      // Writes after the child died surface via exit/error handling.
    });

    await this.request('initialize', {
      clientInfo: {
        name: this.options.clientName ?? 'ember-symphony',
        version: this.options.clientVersion ?? '0.1.0',
      },
      capabilities: { experimentalApi: true },
    });
    this.notify('initialized');
    this.started = true;
  }

  /** `thread/start` -> thread id string. */
  async startThread(): Promise<string> {
    const params: JsonObject = { cwd: this.cwd };
    if (this.options.approvalPolicy !== undefined) {
      params['approvalPolicy'] = this.options.approvalPolicy;
    }
    const sandbox = this.options.threadSandbox ?? this.options.sandbox;
    if (sandbox !== undefined) {
      params['sandbox'] = sandbox;
    }
    const result = asRecord(await this.request('thread/start', params));
    const thread = asRecord(result['thread']);
    const id = stringProp(thread, 'id') ?? stringProp(result, 'id');
    if (!id) {
      throw new Error('response_error: thread/start response did not include a thread id');
    }
    this.startedThreadId = id;
    return id;
  }

  /**
   * `turn/start` with a single text input, then wait for the matching
   * `turn/completed` notification (matched by threadId, and turnId when
   * known). Resolves on status `completed`; rejects on failed/interrupted,
   * silence timeout, user-input-required, or process exit.
   *
   * The targeted TurnStartParams schema has no `title` field, so `title`
   * is accepted for API compatibility but deliberately not sent.
   */
  async startTurn(text: string, title?: string): Promise<TurnExecutionResult> {
    void title;
    const threadId = this.startedThreadId;
    if (!threadId) {
      throw new Error('response_error: turn/start called before thread/start');
    }
    if (this.activeTurn) {
      throw new Error('response_error: a turn is already active on this client');
    }

    let resolveTurn!: (value: TurnExecutionResult) => void;
    let rejectTurn!: (error: Error) => void;
    const promise = new Promise<TurnExecutionResult>((resolve, reject) => {
      resolveTurn = resolve;
      rejectTurn = reject;
    });
    // Mark handled now; awaiting `promise` below still observes rejection.
    void promise.catch(() => undefined);

    const active: ActiveTurn = {
      threadId,
      turnId: undefined,
      promise,
      resolve: resolveTurn,
      reject: rejectTurn,
      silenceTimer: undefined,
    };
    this.activeTurn = active;
    this.resetSilenceTimer(active);

    const params: JsonObject = {
      threadId,
      input: [{ type: 'text', text }],
      cwd: this.cwd,
    };
    const sandboxPolicy = this.options.turnSandboxPolicy ?? this.options.sandboxPolicy;
    if (sandboxPolicy !== undefined) {
      params['sandboxPolicy'] = sandboxPolicy;
    }
    if (this.options.approvalPolicy !== undefined) {
      params['approvalPolicy'] = this.options.approvalPolicy;
    }

    let result: unknown;
    try {
      result = await this.request('turn/start', params);
    } catch (error) {
      this.clearActiveTurn(active);
      throw error instanceof Error ? error : new Error(String(error));
    }

    const turn = asRecord(asRecord(result)['turn']);
    const turnId = stringProp(turn, 'id');
    if (turnId) {
      active.turnId = turnId;
    }

    try {
      return await promise;
    } finally {
      this.clearActiveTurn(active);
    }
  }

  /** End stdin, SIGTERM the process group, await exit, then SIGKILL. Idempotent. */
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = this.closeInternal();
    return this.closing;
  }

  private async closeInternal(): Promise<void> {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      this.child = undefined;
      return;
    }
    try {
      child.stdin?.end();
    } catch {
      // ignore
    }
    if (await this.waitForExit(500)) return;

    this.signalChild('SIGTERM');
    if (await this.waitForExit(2000)) return;

    this.signalChild('SIGKILL');
    await this.waitForExit(1000);
  }

  private signalChild(signal: NodeJS.Signals): void {
    const child = this.child;
    if (!child || child.pid === undefined) return;
    // Kill the whole process group when detached (POSIX).
    if (process.platform !== 'win32') {
      try {
        process.kill(-child.pid, signal);
        return;
      } catch {
        // fall through to direct kill
      }
    }
    try {
      child.kill(signal);
    } catch {
      // ignore
    }
  }

  private waitForExit(timeoutMs: number): Promise<boolean> {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.off('exit', onExit);
        resolve(false);
      }, timeoutMs);
      const onExit = () => {
        clearTimeout(timer);
        resolve(true);
      };
      child.once('exit', onExit);
    });
  }

  private request(method: string, params: unknown): Promise<unknown> {
    if (this.spawnError) return Promise.reject(this.spawnError);
    if (!this.child || this.child.exitCode !== null || this.child.signalCode !== null) {
      const detail =
        this.exitCode !== undefined || this.exitSignal !== undefined
          ? ` (code=${this.exitCode ?? 'null'} signal=${this.exitSignal ?? 'null'})`
          : '';
      return Promise.reject(new Error(`codex process is not running${detail}`));
    }
    const id = this.nextId++;
    const promise = new Promise<unknown>((resolve, reject) => {
      const timer =
        this.readTimeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(
                new Error(
                  `response_timeout: no response to ${method} within ${this.readTimeoutMs}ms`,
                ),
              );
            }, this.readTimeoutMs)
          : undefined;
      this.pending.set(id, { method, resolve, reject, timer });
    });
    void promise.catch(() => undefined);
    if (!this.sendRaw({ jsonrpc: '2.0', id, method, params })) {
      const pending = this.pending.get(id);
      if (pending) {
        this.pending.delete(id);
        if (pending.timer) clearTimeout(pending.timer);
        pending.reject(new Error(`response_error: failed to write ${method} request`));
      }
    }
    return promise;
  }

  private notify(method: string, params?: unknown): void {
    const message: JsonObject =
      params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params };
    this.sendRaw(message);
  }

  private respondToServerRequest(id: string | number, result: unknown): void {
    this.sendRaw({ jsonrpc: '2.0', id, result });
  }

  private respondErrorToServerRequest(id: string | number, code: number, message: string): void {
    this.sendRaw({ jsonrpc: '2.0', id, error: { code, message } });
  }

  private sendRaw(message: JsonObject): boolean {
    const child = this.child;
    if (!child?.stdin || child.stdin.destroyed || !child.stdin.writable) return false;
    try {
      child.stdin.write(`${JSON.stringify(message)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  private onStdoutData(chunk: Buffer): void {
    this.buffer += chunk.toString('utf8');
    if (this.buffer.length > MAX_LINE_BYTES && !this.buffer.includes('\n')) {
      this.emitEvent('malformed', {
        message: 'codex line exceeded 10MB buffer cap; dropping buffered data',
        error: 'malformed line exceeds 10MB buffer cap',
        raw: truncate(this.buffer, RAW_TRUNCATE),
      });
      this.buffer = '';
      this.resetSilenceTimer(this.activeTurn);
      return;
    }
    for (;;) {
      const newlineIndex = this.buffer.indexOf('\n');
      if (newlineIndex < 0) break;
      const line = this.buffer.slice(0, newlineIndex).replace(/\r$/, '');
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line.trim().length === 0) continue;
      this.handleLine(line);
    }
  }

  private handleLine(line: string): void {
    // Any incoming line resets the active turn's silence timer.
    this.resetSilenceTimer(this.activeTurn);
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.emitEvent('malformed', {
        message: `malformed JSON line from codex: ${message}`,
        error: message,
        raw: truncate(line, RAW_TRUNCATE),
      });
      return;
    }
    if (!isRecord(parsed)) {
      this.emitEvent('malformed', {
        message: 'codex message is not a JSON object',
        error: 'non-object JSON-RPC message',
        raw: truncate(line, RAW_TRUNCATE),
      });
      return;
    }

    const hasMethod = typeof parsed['method'] === 'string';
    const id = parsed['id'];
    const hasId = typeof id === 'string' || typeof id === 'number';

    if (hasMethod && hasId) {
      this.handleServerRequest(id as string | number, parsed['method'] as string, parsed['params']);
      return;
    }
    if (hasId && !hasMethod) {
      this.handleResponse(id as string | number, parsed);
      return;
    }
    if (hasMethod) {
      this.handleNotification(parsed['method'] as string, parsed['params']);
      return;
    }
    this.emitEvent('other_message', { message: 'unrecognized codex message', params: parsed });
  }

  private handleResponse(id: string | number, message: JsonObject): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    if (pending.timer) clearTimeout(pending.timer);
    const error = message['error'];
    if (isRecord(error)) {
      const code = error['code'];
      const text = stringProp(error, 'message') ?? JSON.stringify(error);
      pending.reject(
        new Error(`response_error: ${pending.method} failed (${String(code)}): ${text}`),
      );
      return;
    }
    pending.resolve(message['result']);
  }

  private handleNotification(method: string, rawParams: unknown): void {
    const params = asRecord(rawParams);
    const threadId = stringProp(params, 'threadId') ?? this.startedThreadId;
    const turnObj = asRecord(params['turn']);
    const turnId = stringProp(turnObj, 'id') ?? stringProp(params, 'turnId');

    switch (method) {
      case 'turn/started': {
        if (this.activeTurn && turnId) this.activeTurn.turnId = turnId;
        this.emitEvent('turn_started', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          params: rawParams,
        });
        return;
      }
      case 'thread/tokenUsage/updated': {
        const tokenUsage = asRecord(params['tokenUsage']);
        const total = asRecord(tokenUsage['total']);
        const usage = {
          inputTokens: typeof total['inputTokens'] === 'number' ? total['inputTokens'] : 0,
          outputTokens: typeof total['outputTokens'] === 'number' ? total['outputTokens'] : 0,
          totalTokens: typeof total['totalTokens'] === 'number' ? total['totalTokens'] : 0,
        };
        this.emitEvent('token_usage_updated', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          usage,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          totalTokens: usage.totalTokens,
          params: rawParams,
        });
        return;
      }
      case 'turn/completed': {
        const status = stringProp(turnObj, 'status') ?? stringProp(params, 'status') ?? 'unknown';
        const turnError = asRecord(turnObj['error']);
        const errorMessage =
          stringProp(turnError, 'message') ??
          (status === 'completed' ? undefined : `turn ${status}`);
        const completedOk = status === 'completed';
        this.emitEvent(completedOk ? 'turn_completed' : 'turn_failed', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          status,
          message: errorMessage,
          error: completedOk ? undefined : errorMessage,
          params: rawParams,
        });
        const active = this.activeTurn;
        if (active && threadId === active.threadId && (!active.turnId || !turnId || active.turnId === turnId)) {
          const resolvedTurnId = turnId ?? active.turnId ?? '';
          if (completedOk) {
            active.resolve({
              threadId: active.threadId,
              turnId: resolvedTurnId,
              sessionId: sessionIdOf(active.threadId, resolvedTurnId) ?? active.threadId,
              status: 'completed',
            });
          } else {
            active.reject(
              new Error(
                `turn_failed: ${errorMessage ?? `turn ended with status ${status}`}`,
              ),
            );
          }
        }
        return;
      }
      case 'error': {
        const errorObj = asRecord(params['error']);
        const message =
          stringProp(errorObj, 'message') ?? stringProp(params, 'message') ?? 'codex error';
        this.emitEvent('error', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          message,
          error: message,
          willRetry: params['willRetry'],
          params: rawParams,
        });
        return;
      }
      default: {
        this.emitEvent('notification', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          params: rawParams,
        });
        return;
      }
    }
  }

  private handleServerRequest(id: string | number, method: string, rawParams: unknown): void {
    const params = asRecord(rawParams);
    const threadId = stringProp(params, 'threadId') ?? stringProp(params, 'conversationId');
    const turnId = stringProp(params, 'turnId');

    switch (method) {
      case 'item/commandExecution/requestApproval':
      case 'item/fileChange/requestApproval': {
        // Both response schemas: { decision: 'accept' }.
        this.respondToServerRequest(id, { decision: 'accept' });
        this.emitEvent('approval_auto_approved', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          decision: 'accept',
          message: `auto-approved ${method}`,
          params: rawParams,
        });
        return;
      }
      case 'applyPatchApproval':
      case 'execCommandApproval': {
        // Legacy v1-style approvals: { decision: 'approved' } (ReviewDecision).
        this.respondToServerRequest(id, { decision: 'approved' });
        this.emitEvent('approval_auto_approved', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          decision: 'approved',
          message: `auto-approved ${method}`,
          params: rawParams,
        });
        return;
      }
      case 'item/tool/call': {
        // DynamicToolCallResponse: { success, contentItems }.
        this.respondToServerRequest(id, {
          success: false,
          contentItems: [{ type: 'inputText', text: 'unsupported tool' }],
        });
        this.emitEvent('unsupported_tool_call', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          tool: stringProp(params, 'tool'),
          callId: stringProp(params, 'callId'),
          message: 'unsupported tool',
          params: rawParams,
        });
        return;
      }
      case 'item/tool/requestUserInput': {
        this.emitEvent('turn_input_required', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          message: 'codex requested user input; failing the turn (unattended mode)',
          error: 'turn_input_required',
          params: rawParams,
        });
        this.respondErrorToServerRequest(
          id,
          -32000,
          'turn_input_required: user input is not supported in unattended mode',
        );
        const active = this.activeTurn;
        if (active && (!threadId || threadId === active.threadId)) {
          active.reject(
            new Error('turn_input_required: codex requested user input in unattended mode'),
          );
        }
        return;
      }
      case 'item/permissions/requestApproval': {
        const permissions = params['permissions'] ?? {};
        this.respondToServerRequest(id, { permissions, scope: 'turn' });
        this.emitEvent('approval_auto_approved', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          decision: 'accept',
          message: `auto-approved ${method}`,
          params: rawParams,
        });
        return;
      }
      default: {
        this.emitEvent('other_message', {
          method,
          threadId,
          turnId,
          sessionId: sessionIdOf(threadId, turnId),
          message: `unsupported server request: ${method}`,
          params: rawParams,
        });
        this.respondErrorToServerRequest(id, -32601, `method not supported by client: ${method}`);
        return;
      }
    }
  }

  private resetSilenceTimer(active: ActiveTurn | undefined): void {
    if (!active) return;
    if (active.silenceTimer) clearTimeout(active.silenceTimer);
    active.silenceTimer = undefined;
    if (this.turnTimeoutMs > 0) {
      active.silenceTimer = setTimeout(() => {
        if (this.activeTurn !== active) return;
        this.emitEvent('turn_failed', {
          threadId: active.threadId,
          turnId: active.turnId,
          sessionId: sessionIdOf(active.threadId, active.turnId),
          message: `turn_timeout: no codex message received within ${this.turnTimeoutMs}ms`,
          error: 'turn_timeout',
        });
        active.reject(
          new Error(`turn_timeout: no codex message received within ${this.turnTimeoutMs}ms`),
        );
      }, this.turnTimeoutMs);
      active.silenceTimer.unref?.();
    }
  }

  private clearActiveTurn(active: ActiveTurn): void {
    if (active.silenceTimer) clearTimeout(active.silenceTimer);
    active.silenceTimer = undefined;
    if (this.activeTurn === active) this.activeTurn = undefined;
  }

  private failActiveTurn(error: Error): void {
    const active = this.activeTurn;
    if (!active) return;
    active.reject(error);
  }

  private failAllPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(error);
    }
  }

  private emitEvent(
    eventName: string,
    fields: Record<string, unknown>,
  ): void {
    const event = {
      event: eventName,
      type: eventName,
      timestamp: new Date().toISOString(),
      pid: this.pid,
      codexAppServerPid: this.pid,
      ...fields,
    } as unknown as AgentRuntimeEvent;
    try {
      this.onEventCallback?.(event);
    } catch {
      // A throwing observer must not break protocol processing.
    }
  }

  private logStderr(text: string): void {
    const message = truncate(text.trim(), STDERR_TRUNCATE);
    if (!message) return;
    const logger = this.options.logger;
    try {
      if (typeof logger === 'function') {
        logger(message);
      } else if (logger) {
        (logger.error ?? logger.warn ?? logger.info)?.call(logger, message);
      }
    } catch {
      // ignore logger failures
    }
  }
}
