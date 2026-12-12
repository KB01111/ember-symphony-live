import type { WorkspaceHooksConfig } from "./config.js";
import type { Logger } from "./logging.js";
export declare const HOOK_OUTPUT_LIMIT = 8192;
export declare function workspaceKeyFor(identifier: string): string;
export declare function isPathInside(root: string, child: string): boolean;
export interface HookResult {
    ok: boolean;
    error?: string;
    output?: string;
    exitCode: number | null;
}
export interface RunHookOptions {
    timeoutMs?: number;
    env?: Record<string, string | undefined>;
    identifier?: string;
    issueId?: string;
    logger?: Logger;
}
/**
 * Resolve the shell used for hooks / agent launches (`bash -lc` per spec §9.4/§10.1).
 * `SYMPHONY_SHELL` wins. On Windows, PATH `bash` is usually the WSL launcher, which
 * mangles cwd/env; prefer Git Bash when present.
 */
export declare function resolveShellCommand(): string;
/**
 * Run a workspace hook script via `bash -lc`, cwd = workspace directory,
 * enforcing `timeoutMs`. Output (stdout + stderr) is truncated to 8192 chars.
 * Never rejects: failures are reported as `{ ok: false, error }`.
 */
export declare function runHook(script: string, cwd: string, options?: RunHookOptions): Promise<HookResult>;
export interface EnsureWorkspaceResult {
    path: string;
    workspaceKey: string;
    createdNow: boolean;
}
export declare class WorkspaceManager {
    readonly root: string;
    readonly hooks: WorkspaceHooksConfig;
    readonly logger?: Logger;
    constructor(rootAbs: string, hooks: WorkspaceHooksConfig, logger?: Logger);
    pathFor(identifier: string): string;
    ensure(identifier: string): Promise<EnsureWorkspaceResult>;
    remove(identifier: string): Promise<void>;
    /** Run the `before_run` hook; failure is fatal to the attempt (caller checks `ok`). */
    runBeforeRun(identifier: string): Promise<HookResult>;
    /** Run the `after_run` hook; failure is logged and ignored by contract. */
    runAfterRun(identifier: string): Promise<HookResult>;
}
