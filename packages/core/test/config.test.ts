import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  WorkflowError,
  resolveConfig,
  validateForDispatch,
} from "../src/index.js";

const workflowDir = path.resolve("/tmp/symphony-test-workflow");

function resolve(
  config: Record<string, unknown>,
  env: Record<string, string | undefined> = {},
) {
  return resolveConfig({ config }, { workflowDir, env });
}

describe("resolveConfig defaults", () => {
  it("applies §6.4 defaults for an empty config", () => {
    const cfg = resolve({});
    expect(cfg.trackerKind).toBe("");
    expect(cfg.trackerProvider).toEqual({});
    expect(cfg.requiredLabels).toEqual([]);
    expect(cfg.activeStates).toEqual([]);
    expect(cfg.terminalStates).toEqual([]);
    expect(cfg.pollingIntervalMs).toBe(30000);
    expect(cfg.workspaceRoot.endsWith("symphony_workspaces")).toBe(true);
    expect(cfg.hooks).toEqual({
      afterCreate: null,
      beforeRun: null,
      afterRun: null,
      beforeRemove: null,
      timeoutMs: 60000,
    });
    expect(cfg.maxConcurrentAgents).toBe(10);
    expect(cfg.maxTurns).toBe(20);
    expect(cfg.maxRetryBackoffMs).toBe(300000);
    expect(cfg.maxConcurrentAgentsByState.size).toBe(0);
    expect(cfg.codexCommand).toBe("codex app-server");
    expect(cfg.codexTurnTimeoutMs).toBe(3600000);
    expect(cfg.codexReadTimeoutMs).toBe(5000);
    expect(cfg.codexStallTimeoutMs).toBe(300000);
    expect(cfg.serverPort).toBeNull();
  });

  it("reads configured values", () => {
    const cfg = resolve({
      tracker: {
        kind: "github",
        required_labels: ["bug"],
        active_states: ["Todo"],
        terminal_states: ["Done"],
      },
      polling: { interval_ms: 5000 },
      agent: { max_concurrent_agents: 3, max_turns: 7 },
      codex: { command: "my-codex", turn_timeout_ms: 1000 },
      server: { port: 8080 },
    });
    expect(cfg.trackerKind).toBe("github");
    expect(cfg.requiredLabels).toEqual(["bug"]);
    expect(cfg.pollingIntervalMs).toBe(5000);
    expect(cfg.maxConcurrentAgents).toBe(3);
    expect(cfg.maxTurns).toBe(7);
    expect(cfg.codexCommand).toBe("my-codex");
    expect(cfg.codexTurnTimeoutMs).toBe(1000);
    expect(cfg.serverPort).toBe(8080);
  });

  it("falls back to the default for a non-positive polling interval", () => {
    expect(resolve({ polling: { interval_ms: 0 } }).pollingIntervalMs).toBe(
      30000,
    );
    expect(resolve({ polling: { interval_ms: -5 } }).pollingIntervalMs).toBe(
      30000,
    );
  });
});

describe("resolveConfig $VAR expansion", () => {
  it("expands $VAR recursively in tracker.provider (missing -> empty)", () => {
    const cfg = resolve(
      {
        tracker: {
          kind: "github",
          provider: {
            token: "$MY_TOKEN",
            nested: { list: ["$HOST", "plain"] },
          },
        },
      },
      { MY_TOKEN: "secret-value", HOST: "example.test" },
    );
    expect(cfg.trackerProvider).toEqual({
      token: "secret-value",
      nested: { list: ["example.test", "plain"] },
    });
  });

  it("expands $VAR to empty string when unset", () => {
    const cfg = resolve({
      tracker: { kind: "github", provider: { token: "$NOPE_UNSET" } },
    });
    expect(cfg.trackerProvider.token).toBe("");
  });

  it("expands $VAR in workspace.root and codex.command", () => {
    const cfg = resolve(
      {
        workspace: { root: "$WS_ROOT" },
        codex: { command: "$CODEX_BIN app-server" },
      },
      { WS_ROOT: "/var/ws", CODEX_BIN: "/usr/local/bin/codex" },
    );
    expect(cfg.workspaceRoot).toBe(path.resolve("/var/ws"));
    expect(cfg.codexCommand).toBe("/usr/local/bin/codex app-server");
  });
});

describe("resolveConfig workspace.root", () => {
  it("resolves a relative root against the workflow directory", () => {
    const cfg = resolve({ workspace: { root: "workspaces" } });
    expect(cfg.workspaceRoot).toBe(path.resolve(workflowDir, "workspaces"));
    expect(path.isAbsolute(cfg.workspaceRoot)).toBe(true);
  });

  it("normalizes .. segments in a relative root", () => {
    const cfg = resolve({ workspace: { root: "../shared-ws" } });
    expect(cfg.workspaceRoot).toBe(
      path.resolve(workflowDir, "..", "shared-ws"),
    );
  });

  it("expands ~ to the home directory", () => {
    const cfg = resolve({ workspace: { root: "~/sym-ws" } });
    expect(cfg.workspaceRoot.endsWith("sym-ws")).toBe(true);
    expect(cfg.workspaceRoot).not.toContain("~");
  });
});

describe("resolveConfig strict validation", () => {
  it("throws invalid_config for a non-positive max_turns", () => {
    for (const bad of [0, -1, 1.5, "abc"]) {
      expect(() => resolve({ agent: { max_turns: bad } })).toThrow(
        WorkflowError,
      );
      try {
        resolve({ agent: { max_turns: bad } });
        expect.unreachable();
      } catch (err) {
        expect((err as WorkflowError).code).toBe("invalid_config");
      }
    }
  });

  it("throws invalid_config for an invalid hooks.timeout_ms", () => {
    for (const bad of [0, -10, "soon"]) {
      try {
        resolve({ hooks: { timeout_ms: bad } });
        expect.unreachable();
      } catch (err) {
        expect((err as WorkflowError).code).toBe("invalid_config");
      }
    }
  });
});

describe("maxConcurrentAgentsByState", () => {
  it("trims/lowercases keys and ignores invalid entries", () => {
    const cfg = resolve({
      agent: {
        max_concurrent_agents_by_state: {
          " Todo ": 2,
          INPROGRESS: 3,
          bad: 0,
          worse: "nope",
          gone: -1,
        },
      },
    });
    expect(cfg.maxConcurrentAgentsByState.get("todo")).toBe(2);
    expect(cfg.maxConcurrentAgentsByState.get("inprogress")).toBe(3);
    expect(cfg.maxConcurrentAgentsByState.size).toBe(2);
  });
});

describe("validateForDispatch", () => {
  it("passes a complete config", () => {
    const cfg = resolve({
      tracker: { kind: "github", active_states: ["Todo"] },
    });
    expect(validateForDispatch(cfg, ["github"])).toEqual([]);
  });

  it("flags missing/unsupported kind, empty command, and empty active states", () => {
    const cfg = resolve({});
    const problems = validateForDispatch({ ...cfg }, ["github"]);
    expect(problems.some((p) => p.includes("tracker.kind"))).toBe(true);
    expect(problems.some((p) => p.includes("active_states"))).toBe(true);

    const unsupported = resolve({
      tracker: { kind: "linear", active_states: ["Todo"] },
    });
    expect(validateForDispatch(unsupported, ["github"])).toEqual([
      expect.stringContaining("not supported"),
    ]);

    const emptyCommand = resolve({
      tracker: { kind: "github", active_states: ["Todo"] },
      codex: { command: "$EMPTY_BIN" },
    });
    expect(emptyCommand.codexCommand).toBe("");
    expect(
      validateForDispatch(emptyCommand, ["github"]).some((p) =>
        p.includes("codex.command"),
      ),
    ).toBe(true);
  });
});
