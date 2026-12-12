import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { hookEnv } from "./env.js";
export const HOOK_OUTPUT_LIMIT = 8192;
export function workspaceKeyFor(identifier) {
    const sanitized = identifier.replace(/[^A-Za-z0-9._-]/g, "_");
    if (sanitized === identifier) {
        return sanitized;
    }
    const hash = createHash("sha256")
        .update(identifier, "utf8")
        .digest("hex")
        .slice(0, 16);
    return `${sanitized}-${hash}`;
}
export function isPathInside(root, child) {
    const resolvedRoot = path.resolve(root);
    const resolvedChild = path.resolve(child);
    const relative = path.relative(resolvedRoot, resolvedChild);
    if (relative === "")
        return true;
    if (path.isAbsolute(relative))
        return false;
    return relative !== ".." && !relative.startsWith(`..${path.sep}`);
}
/**
 * Resolve the shell used for hooks / agent launches (`bash -lc` per spec §9.4/§10.1).
 * `SYMPHONY_SHELL` wins. On Windows, PATH `bash` is usually the WSL launcher, which
 * mangles cwd/env; prefer Git Bash when present.
 */
export function resolveShellCommand() {
    const override = process.env.SYMPHONY_SHELL;
    if (override)
        return override;
    if (process.platform === "win32") {
        const candidates = [
            path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe"),
            "C:\\Program Files\\Git\\bin\\bash.exe",
            "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
        ];
        for (const candidate of candidates) {
            if (existsSync(candidate))
                return candidate;
        }
    }
    return "bash";
}
function truncate(text) {
    return text.length > HOOK_OUTPUT_LIMIT
        ? text.slice(0, HOOK_OUTPUT_LIMIT)
        : text;
}
/**
 * Run a workspace hook script via `bash -lc`, cwd = workspace directory,
 * enforcing `timeoutMs`. Output (stdout + stderr) is truncated to 8192 chars.
 * Never rejects: failures are reported as `{ ok: false, error }`.
 */
export function runHook(script, cwd, options = {}) {
    const timeoutMs = options.timeoutMs ?? 60000;
    const env = options.env ??
        hookEnv(process.env, {
            ...(options.identifier !== undefined
                ? { identifier: options.identifier }
                : {}),
            ...(options.issueId !== undefined ? { id: options.issueId } : {}),
        });
    return new Promise((resolve) => {
        let settled = false;
        let output = "";
        let timedOut = false;
        let timer;
        const finish = (result) => {
            if (settled)
                return;
            settled = true;
            if (timer !== undefined)
                clearTimeout(timer);
            resolve(result);
        };
        let child;
        try {
            child = spawn(resolveShellCommand(), ["-lc", script], { cwd, env });
        }
        catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            finish({ ok: false, error: detail, output: "", exitCode: null });
            return;
        }
        timer = setTimeout(() => {
            timedOut = true;
            try {
                child.kill("SIGKILL");
            }
            catch {
                // Child may already have exited.
            }
            finish({
                ok: false,
                error: `hook timed out after ${timeoutMs}ms`,
                output: truncate(output),
                exitCode: null,
            });
        }, timeoutMs);
        child.stdout?.on("data", (chunk) => {
            output = truncate(output + String(chunk));
        });
        child.stderr?.on("data", (chunk) => {
            output = truncate(output + String(chunk));
        });
        child.on("error", (err) => {
            const detail = err instanceof Error ? err.message : String(err);
            finish({
                ok: false,
                error: detail,
                output: truncate(output),
                exitCode: null,
            });
        });
        child.on("close", (code) => {
            if (timedOut) {
                finish({
                    ok: false,
                    error: `hook timed out after ${timeoutMs}ms`,
                    output: truncate(output),
                    exitCode: code,
                });
                return;
            }
            if (code === 0) {
                finish({ ok: true, output: truncate(output), exitCode: code });
            }
            else {
                const suffix = output.trim() !== "" ? `: ${truncate(output).trim()}` : "";
                finish({
                    ok: false,
                    error: `hook exited with code ${code}${suffix}`,
                    output: truncate(output),
                    exitCode: code,
                });
            }
        });
    });
}
export class WorkspaceManager {
    root;
    hooks;
    logger;
    constructor(rootAbs, hooks, logger) {
        this.root = path.resolve(rootAbs);
        this.hooks = hooks;
        this.logger = logger;
    }
    pathFor(identifier) {
        const key = workspaceKeyFor(identifier);
        const workspacePath = path.join(this.root, key);
        if (!isPathInside(this.root, workspacePath)) {
            throw new Error(`workspace path for '${identifier}' escapes workspace root`);
        }
        return workspacePath;
    }
    async ensure(identifier) {
        const workspaceKey = workspaceKeyFor(identifier);
        const workspacePath = this.pathFor(identifier);
        let existing;
        try {
            existing = await stat(workspacePath);
        }
        catch (err) {
            if (err.code !== "ENOENT")
                throw err;
        }
        if (existing) {
            if (!existing.isDirectory()) {
                throw new Error(`workspace path exists and is not a directory: ${workspacePath}`);
            }
            return { path: workspacePath, workspaceKey, createdNow: false };
        }
        await mkdir(workspacePath, { recursive: true });
        if (this.hooks.afterCreate) {
            this.logger?.info("workspace_hook_started", {
                hook: "after_create",
                issue_identifier: identifier,
                workspace_path: workspacePath,
            });
            const result = await runHook(this.hooks.afterCreate, workspacePath, {
                timeoutMs: this.hooks.timeoutMs,
                identifier,
                logger: this.logger,
            });
            if (!result.ok) {
                this.logger?.error("workspace_hook_failed", {
                    hook: "after_create",
                    issue_identifier: identifier,
                    workspace_path: workspacePath,
                    error: result.error,
                });
                // Remove the partially-created workspace so a retry starts clean.
                await rm(workspacePath, {
                    recursive: true,
                    force: true,
                    maxRetries: 5,
                    retryDelay: 100,
                }).catch(() => undefined);
                throw new Error(`after_create hook failed for '${identifier}': ${result.error ?? "unknown error"}`);
            }
            this.logger?.info("workspace_hook_completed", {
                hook: "after_create",
                issue_identifier: identifier,
                workspace_path: workspacePath,
            });
        }
        return { path: workspacePath, workspaceKey, createdNow: true };
    }
    async remove(identifier) {
        const workspacePath = this.pathFor(identifier);
        let exists = true;
        try {
            await stat(workspacePath);
        }
        catch {
            exists = false;
        }
        if (!exists)
            return;
        if (this.hooks.beforeRemove) {
            const result = await runHook(this.hooks.beforeRemove, workspacePath, {
                timeoutMs: this.hooks.timeoutMs,
                identifier,
                logger: this.logger,
            });
            if (!result.ok) {
                this.logger?.warn("workspace_hook_failed", {
                    hook: "before_remove",
                    issue_identifier: identifier,
                    workspace_path: workspacePath,
                    error: result.error,
                });
            }
        }
        await rm(workspacePath, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 100,
        });
    }
    /** Run the `before_run` hook; failure is fatal to the attempt (caller checks `ok`). */
    async runBeforeRun(identifier) {
        if (!this.hooks.beforeRun)
            return { ok: true, exitCode: 0 };
        return runHook(this.hooks.beforeRun, this.pathFor(identifier), {
            timeoutMs: this.hooks.timeoutMs,
            identifier,
            logger: this.logger,
        });
    }
    /** Run the `after_run` hook; failure is logged and ignored by contract. */
    async runAfterRun(identifier) {
        if (!this.hooks.afterRun)
            return { ok: true, exitCode: 0 };
        const result = await runHook(this.hooks.afterRun, this.pathFor(identifier), {
            timeoutMs: this.hooks.timeoutMs,
            identifier,
            logger: this.logger,
        });
        if (!result.ok) {
            this.logger?.warn("workspace_hook_failed", {
                hook: "after_run",
                issue_identifier: identifier,
                error: result.error,
            });
        }
        return result;
    }
}
//# sourceMappingURL=workspace.js.map