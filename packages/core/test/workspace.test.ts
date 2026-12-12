import { spawnSync } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  WorkspaceManager,
  isPathInside,
  runHook,
  workspaceKeyFor,
  type WorkspaceHooksConfig,
} from "../src/index.js";

const hasBash =
  spawnSync("bash", ["-lc", "true"], { stdio: "ignore" }).status === 0;

function hooks(overrides: Partial<WorkspaceHooksConfig> = {}): WorkspaceHooksConfig {
  return {
    afterCreate: null,
    beforeRun: null,
    afterRun: null,
    beforeRemove: null,
    timeoutMs: 60000,
    ...overrides,
  };
}

describe("workspaceKeyFor", () => {
  it("leaves a clean identifier unchanged", () => {
    expect(workspaceKeyFor("ABC-123")).toBe("ABC-123");
    expect(workspaceKeyFor("a.b_c-1")).toBe("a.b_c-1");
  });

  it("replaces disallowed characters with '_' and appends a hash suffix", () => {
    const key = workspaceKeyFor("ABC/123");
    expect(key).toMatch(/^ABC_123-[0-9a-f]{16}$/);
    // Deterministic for the same identifier.
    expect(workspaceKeyFor("ABC/123")).toBe(key);
  });

  it("gives distinct keys to distinct identifiers that sanitize identically", () => {
    // "A/1", "A:1" and "A 1" all sanitize to "A_1"; hash suffix must differ.
    const keys = [
      workspaceKeyFor("A/1"),
      workspaceKeyFor("A:1"),
      workspaceKeyFor("A 1"),
    ];
    expect(new Set(keys).size).toBe(3);
    for (const key of keys) {
      expect(key.startsWith("A_1-")).toBe(true);
    }
  });
});

describe("isPathInside", () => {
  const root = path.resolve("/tmp/symphony-ws-root");

  it("accepts a direct child and a nested descendant", () => {
    expect(isPathInside(root, path.join(root, "ABC-1"))).toBe(true);
    expect(isPathInside(root, path.join(root, "ABC-1", "sub"))).toBe(true);
  });

  it("accepts the root itself", () => {
    expect(isPathInside(root, root)).toBe(true);
  });

  it("rejects parents, siblings, and prefix-trick paths", () => {
    expect(isPathInside(root, path.resolve(root, ".."))).toBe(false);
    expect(isPathInside(root, path.join(path.dirname(root), "other"))).toBe(
      false,
    );
    expect(isPathInside(root, `${root}-evil`)).toBe(false);
    expect(isPathInside(root, path.resolve(root, "..", "evil"))).toBe(false);
  });
});

describe("WorkspaceManager", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "symphony-ws-test-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("pathFor maps identifiers deterministically under the root", () => {
    const wm = new WorkspaceManager(root, hooks());
    expect(wm.pathFor("ABC-123")).toBe(path.join(root, "ABC-123"));
    expect(wm.pathFor("ABC/123")).toBe(
      path.join(root, workspaceKeyFor("ABC/123")),
    );
  });

  it("ensure creates the directory once and reports createdNow", async () => {
    const wm = new WorkspaceManager(root, hooks());
    const first = await wm.ensure("ABC-123");
    expect(first.createdNow).toBe(true);
    expect(first.path).toBe(path.join(root, "ABC-123"));
    await expect(access(first.path)).resolves.toBeUndefined();

    const second = await wm.ensure("ABC-123");
    expect(second.createdNow).toBe(false);
    expect(second.path).toBe(first.path);
  });

  it("remove deletes the workspace (idempotent)", async () => {
    const wm = new WorkspaceManager(root, hooks());
    await wm.ensure("ABC-9");
    await wm.remove("ABC-9");
    await expect(access(path.join(root, "ABC-9"))).rejects.toThrow();
    await expect(wm.remove("ABC-9")).resolves.toBeUndefined();
  });

  it("remove runs beforeRemove but still deletes when it fails", async (ctx) => {
    if (!hasBash) {
      ctx.skip();
      return;
    }
    const wm = new WorkspaceManager(
      root,
      hooks({ beforeRemove: "touch before-remove-ran; exit 3" }),
    );
    const { path: wsPath } = await wm.ensure("ABC-7");
    await wm.remove("ABC-7");
    // Directory gone despite the hook failure.
    await expect(access(wsPath)).rejects.toThrow();
  });
});

describe("WorkspaceManager hooks (bash)", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "symphony-ws-hooks-test-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it.runIf(hasBash)(
    "runs after_create only on creation, with issue env vars set",
    async () => {
      const wm = new WorkspaceManager(
        root,
        hooks({
          afterCreate:
            'printf %s "$SYMPHONY_ISSUE_IDENTIFIER" > hook-ran.txt',
        }),
      );
      const first = await wm.ensure("HOOK-1");
      expect(first.createdNow).toBe(true);
      const marker = path.join(first.path, "hook-ran.txt");
      const { readFile } = await import("node:fs/promises");
      expect(await readFile(marker, "utf8")).toBe("HOOK-1");

      // Delete the marker and ensure again: reused workspace must not re-run.
      await rm(marker, { force: true });
      const second = await wm.ensure("HOOK-1");
      expect(second.createdNow).toBe(false);
      await expect(access(marker)).rejects.toThrow();
    },
  );

  it.runIf(hasBash)(
    "aborts creation and removes the partial dir when after_create fails",
    async () => {
      const wm = new WorkspaceManager(
        root,
        hooks({ afterCreate: "touch partial.txt; exit 1" }),
      );
      await expect(wm.ensure("BAD-1")).rejects.toThrow(/after_create/);
      await expect(access(path.join(root, "BAD-1"))).rejects.toThrow();
    },
  );

  it.runIf(hasBash)("runHook enforces the timeout", async () => {
    const result = await runHook("sleep 10", root, { timeoutMs: 100 });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("timed out");
  });

  it.runIf(hasBash)("runHook reports a non-zero exit as failure", async () => {
    const result = await runHook("echo hello; exit 2", root, {});
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect(result.output).toContain("hello");
  });

  it.runIf(hasBash)("runHook truncates output to 8192 chars", async () => {
    const result = await runHook(
      "python3 -c \"print('x' * 20000)\" 2>/dev/null || awk 'BEGIN{for(i=0;i<20000;i++)printf \"x\"}'",
      root,
      {},
    );
    expect(result.ok).toBe(true);
    expect(result.output?.length).toBeLessThanOrEqual(8192);
  });

  it("creates a plain marker file check for skip plumbing", async () => {
    const file = path.join(root, "marker.txt");
    await writeFile(file, "ok", "utf8");
    await expect(access(file)).resolves.toBeUndefined();
  });
});
