import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { WorkspaceHooksConfig } from "./config.js";
import { hookEnv } from "./env.js";
import type { Logger } from "./logging.js";

export const HOOK_OUTPUT_LIMIT = 8192;

export function workspaceKeyFor(identifier: string): string {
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

export function isPathInside(root: string, child: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedChild = path.resolve(child);
  const relative = path.relative(resolvedRoot, resolvedChild);
  if (relative === "") return true;
  if (path.isAbsolute(relative)) return false;
  return relative !== ".." && !relative.startsWith(`..${path.sep}`);
}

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
export function resolveShellCommand(): string {
  const override = process.env.SYMPHONY_SHELL;
  if (override) return override;
  if (process.platform === "win32") {
    const candidates = [
      path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe"),
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
  }
  return "bash";
}

/** Kill a hook process tree best-effort (grandchildren must not hold the workspace cwd). */
async function killProcessTree(child: ReturnType<typeof spawn>): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) {
    try {
      child.kill("SIGKILL");
    } catch {
      // already exited
    }
    return;
  }
  if (process.platform === "win32") {
    await new Promise<void>((resolve) => {
      let done = false;
      const finishKill = (): void => {
        if (done) return;
        done = true;
        resolve();
      };
      try {
        const tk = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
          stdio: "ignore",
        });
        tk.on("error", () => {
          try {
            child.kill("SIGKILL");
          } catch {
            // already exited
          }
          finishKill();
        });
        tk.on("close", finishKill);
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {
          // already exited
        }
        finishKill();
      }
    });
    // Brief settle so Windows releases cwd handles before callers clean up.
    await new Promise((r) => setTimeout(r, 50));
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // already exited
    }
  }
}

function truncate(text: string): string {
  return text.length > HOOK_OUTPUT_LIMIT
    ? text.slice(0, HOOK_OUTPUT_LIMIT)
    : text;
}

/**
 * Run a workspace hook script via `bash -lc`, cwd = workspace directory,
 * enforcing `timeoutMs`. Output (stdout + stderr) is truncated to 8192 chars.
 * Never rejects: failures are reported as `{ ok: false, error }`.
 */
export function runHook(
  script: string,
  cwd: string,
  options: RunHookOptions = {},
): Promise<HookResult> {
  const timeoutMs = options.timeoutMs ?? 60000;
  const env =
    options.env ??
    hookEnv(process.env, {
      ...(options.identifier !== undefined
        ? { identifier: options.identifier }
        : {}),
      ...(options.issueId !== undefined ? { id: options.issueId } : {}),
    });
  return new Promise<HookResult>((resolve) => {
    let settled = false;
    let output = "";
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: HookResult): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(result);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(resolveShellCommand(), ["-lc", script], {
        cwd,
        env,
        detached: process.platform !== "win32",
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      finish({ ok: false, error: detail, output: "", exitCode: null });
      return;
    }

    timer = setTimeout(() => {
      timedOut = true;
      void killProcessTree(child).then(() => {
        finish({
          ok: false,
          error: `hook timed out after ${timeoutMs}ms`,
          output: truncate(output),
          exitCode: null,
        });
      });
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer | string) => {
      output = truncate(output + String(chunk));
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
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
      } else {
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

export interface EnsureWorkspaceResult {
  path: string;
  workspaceKey: string;
  createdNow: boolean;
}

export class WorkspaceManager {
  readonly root: string;
  readonly hooks: WorkspaceHooksConfig;
  readonly logger?: Logger;

  constructor(rootAbs: string, hooks: WorkspaceHooksConfig, logger?: Logger) {
    this.root = path.resolve(rootAbs);
    this.hooks = hooks;
    this.logger = logger;
  }

  pathFor(identifier: string): string {
    const key = workspaceKeyFor(identifier);
    const workspacePath = path.join(this.root, key);
    if (!isPathInside(this.root, workspacePath)) {
      throw new Error(
        `workspace path for '${identifier}' escapes workspace root`,
      );
    }
    return workspacePath;
  }

  async ensure(identifier: string): Promise<EnsureWorkspaceResult> {
    const workspaceKey = workspaceKeyFor(identifier);
    const workspacePath = this.pathFor(identifier);

    let existing: Awaited<ReturnType<typeof stat>> | undefined;
    try {
      existing = await stat(workspacePath);
    } catch (err) {
      if ((err as { code?: unknown }).code !== "ENOENT") throw err;
    }

    if (existing) {
      if (!existing.isDirectory()) {
        throw new Error(
          `workspace path exists and is not a directory: ${workspacePath}`,
        );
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
        throw new Error(
          `after_create hook failed for '${identifier}': ${result.error ?? "unknown error"}`,
        );
      }
      this.logger?.info("workspace_hook_completed", {
        hook: "after_create",
        issue_identifier: identifier,
        workspace_path: workspacePath,
      });
    }

    return { path: workspacePath, workspaceKey, createdNow: true };
  }

  async remove(identifier: string): Promise<void> {
    const workspacePath = this.pathFor(identifier);

    let exists = true;
    try {
      await stat(workspacePath);
    } catch {
      exists = false;
    }
    if (!exists) return;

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
  async runBeforeRun(identifier: string): Promise<HookResult> {
    if (!this.hooks.beforeRun) return { ok: true, exitCode: 0 };
    return runHook(this.hooks.beforeRun, this.pathFor(identifier), {
      timeoutMs: this.hooks.timeoutMs,
      identifier,
      logger: this.logger,
    });
  }

  /** Run the `after_run` hook; failure is logged and ignored by contract. */
  async runAfterRun(identifier: string): Promise<HookResult> {
    if (!this.hooks.afterRun) return { ok: true, exitCode: 0 };
    const result = await runHook(
      this.hooks.afterRun,
      this.pathFor(identifier),
      {
        timeoutMs: this.hooks.timeoutMs,
        identifier,
        logger: this.logger,
      },
    );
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
