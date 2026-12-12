import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  WorkflowError,
  WorkspaceManager,
  type AgentRunnerLike,
  type AgentRuntimeEvent,
  type Clock,
  type EffectiveConfig,
  type Issue,
  type Logger,
  type RunAttemptInput,
  type RunAttemptOutcome,
  type TrackerAdapter,
} from "@symphony/core";
import { Orchestrator, retryDelayMs, type WorkflowSnapshot } from "../src/index.js";

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

/** Deterministic clock: timers fire only when `advance` moves time. */
class ManualClock implements Clock {
  private current: number;
  private nextId = 1;
  private timers: Array<{ id: number; due: number; fn: () => void }> = [];

  constructor(start = 1_700_000_000_000) {
    this.current = start;
  }

  now(): number {
    return this.current;
  }

  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.push({ id, due: this.current + Math.max(0, ms), fn });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.timers = this.timers.filter((t) => t.id !== handle);
  }

  advance(ms: number): void {
    const target = this.current + ms;
    for (;;) {
      this.timers.sort((a, b) => a.due - b.due || a.id - b.id);
      const next = this.timers.find((t) => t.due <= target);
      if (!next) break;
      this.current = next.due;
      this.timers = this.timers.filter((t) => t.id !== next.id);
      next.fn();
    }
    this.current = target;
  }
}

function normalize(state: string): string {
  return state.trim().toLowerCase();
}

class FakeTracker implements TrackerAdapter {
  readonly issues = new Map<string, Issue>();
  failByStates = false;
  failByIds = false;
  byStatesCalls = 0;
  byIdsCalls = 0;
  gateByStates: Promise<void> | null = null;

  constructor(issues: Issue[] = []) {
    for (const issue of issues) this.issues.set(issue.id, issue);
  }

  set(issue: Issue): void {
    this.issues.set(issue.id, issue);
  }

  async fetchIssuesByStates(states: string[]): Promise<Issue[]> {
    this.byStatesCalls++;
    if (this.gateByStates) await this.gateByStates;
    if (this.failByStates) throw new Error("tracker states unavailable");
    if (states.length === 0) return [];
    const wanted = new Set(states.map(normalize));
    return [...this.issues.values()].filter((i) => wanted.has(normalize(i.state)));
  }

  async fetchIssuesByIds(ids: string[]): Promise<Issue[]> {
    this.byIdsCalls++;
    if (this.failByIds) throw new Error("tracker ids unavailable");
    if (ids.length === 0) return [];
    return ids
      .map((id) => this.issues.get(id))
      .filter((i): i is Issue => i !== undefined);
  }
}

interface HeldAttempt {
  input: RunAttemptInput;
  resolve: (outcome: RunAttemptOutcome) => void;
}

class FakeRunner implements AgentRunnerLike {
  readonly calls: RunAttemptInput[] = [];
  readonly outcomes: RunAttemptOutcome[] = [];
  holdAll = false;
  private held: HeldAttempt[] = [];

  get heldCount(): number {
    return this.held.length;
  }

  async runAttempt(input: RunAttemptInput): Promise<RunAttemptOutcome> {
    this.calls.push(input);
    if (this.holdAll) {
      return new Promise<RunAttemptOutcome>((resolve) => {
        const held: HeldAttempt = { input, resolve };
        this.held.push(held);
        const onAbort = () => {
          this.held = this.held.filter((h) => h !== held);
          resolve({ status: "failed", error: "aborted" });
        };
        if (input.signal.aborted) {
          onAbort();
        } else {
          input.signal.addEventListener("abort", onAbort, { once: true });
        }
      });
    }
    return this.outcomes.shift() ?? { status: "succeeded" };
  }

  releaseAll(outcome: RunAttemptOutcome = { status: "succeeded" }): void {
    const held = this.held;
    this.held = [];
    for (const h of held) h.resolve(outcome);
  }

  identifiers(): string[] {
    return this.calls.map((c) => c.issue.identifier);
  }
}

const silentLogger: Logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silentLogger,
};

function makeIssue(overrides: Partial<Issue> = {}): Issue {
  const identifier = overrides.identifier ?? "ABC-1";
  return {
    id: overrides.id ?? "id-abc-1",
    identifier,
    title: overrides.title ?? `Issue ${identifier}`,
    description: null,
    priority: null,
    state: "Todo",
    branchName: null,
    url: `https://tracker.example/issues/${identifier}`,
    assigneeId: null,
    labels: [],
    blockedBy: [],
    dispatchable: true,
    nativeRef: null,
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: null,
    ...overrides,
  };
}

function makeConfig(
  workspaceRoot: string,
  overrides: Partial<EffectiveConfig> = {},
): EffectiveConfig {
  return {
    trackerKind: "fake",
    trackerProvider: {},
    requiredLabels: [],
    activeStates: ["Todo", "In Progress"],
    terminalStates: ["Done"],
    pollingIntervalMs: 30000,
    workspaceRoot,
    hooks: {
      afterCreate: null,
      beforeRun: null,
      afterRun: null,
      beforeRemove: null,
      timeoutMs: 60000,
    },
    maxConcurrentAgents: 10,
    maxTurns: 20,
    maxRetryBackoffMs: 300000,
    maxConcurrentAgentsByState: new Map(),
    codexCommand: "codex app-server",
    codexApprovalPolicy: null,
    codexThreadSandbox: null,
    codexTurnSandboxPolicy: null,
    codexTurnTimeoutMs: 3600000,
    codexReadTimeoutMs: 5000,
    codexStallTimeoutMs: 300000,
    serverPort: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const tempRoots: string[] = [];

afterEach(async () => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop();
    if (root) await rm(root, { recursive: true, force: true });
  }
});

async function flush(rounds = 60): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setImmediate(r));
  }
}

async function until(condition: () => boolean, label = "condition"): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (condition()) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error(`timed out waiting for ${label}`);
}

interface Harness {
  orch: Orchestrator;
  tracker: FakeTracker;
  runner: FakeRunner;
  clock: ManualClock;
  workspaces: WorkspaceManager;
  root: string;
  state: { snapshot: WorkflowSnapshot; throws: boolean; error: Error };
}

async function makeHarness(
  opts: {
    issues?: Issue[];
    config?: Partial<EffectiveConfig>;
    promptTemplate?: string;
  } = {},
): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), "symphony-orch-test-"));
  tempRoots.push(root);
  const clock = new ManualClock();
  const tracker = new FakeTracker(opts.issues ?? []);
  const runner = new FakeRunner();
  const config = makeConfig(root, opts.config);
  const workspaces = new WorkspaceManager(root, config.hooks, silentLogger);
  const state: Harness["state"] = {
    snapshot: {
      config,
      promptTemplate:
        opts.promptTemplate ?? "Work on {{ issue.identifier }} (attempt={{ attempt }})",
    },
    throws: false,
    error: new Error("bad config"),
  };
  const orch = new Orchestrator({
    tracker,
    workspaces,
    agentRunner: runner,
    configProvider: () => {
      if (state.throws) throw state.error;
      return state.snapshot;
    },
    logger: silentLogger,
    clock,
  });
  return { orch, tracker, runner, clock, workspaces, root, state };
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("retryDelayMs", () => {
  it("doubles from 10s and caps at maxMs", () => {
    expect(retryDelayMs(1, 300000)).toBe(10000);
    expect(retryDelayMs(2, 300000)).toBe(20000);
    expect(retryDelayMs(3, 300000)).toBe(40000);
    expect(retryDelayMs(10, 300000)).toBe(300000);
    expect(retryDelayMs(3, 25000)).toBe(25000);
  });
});

describe("dispatch ordering", () => {
  it("sorts by priority bucket, then oldest created_at, then identifier", async () => {
    const issues = [
      makeIssue({ id: "d", identifier: "ZZZ-1", priority: 1, createdAt: "2024-01-01T00:00:00Z" }),
      makeIssue({ id: "e", identifier: "AAA-1", priority: 1, createdAt: "2024-01-01T00:00:00Z" }),
      makeIssue({ id: "b", identifier: "ABC-2", priority: 1, createdAt: "2024-01-03T00:00:00Z" }),
      makeIssue({ id: "a", identifier: "ABC-3", priority: 2, createdAt: "2023-12-01T00:00:00Z" }),
      makeIssue({ id: "c", identifier: "ABC-4", priority: null, createdAt: "2023-01-01T00:00:00Z" }),
      makeIssue({ id: "f", identifier: "ABC-5", priority: 5, createdAt: "2024-06-01T00:00:00Z" }),
    ];
    const h = await makeHarness({ issues });
    h.runner.holdAll = true;

    await h.orch.tick();
    await until(() => h.runner.calls.length === 6, "all dispatched");

    // Dispatch order is the claim insertion order (workers race on async
    // workspace creation afterwards, so runAttempt order is not stable).
    expect([...h.orch.claimed]).toEqual([
      "e", // AAA-1: p1, oldest, identifier tiebreak
      "d", // ZZZ-1: p1, oldest
      "b", // ABC-2: p1, newer
      "a", // ABC-3: p2 (older but lower priority bucket wins ordering)
      "c", // ABC-4: null priority -> bucket 99, oldest within bucket
      "f", // ABC-5: priority 5 -> bucket 99
    ]);
    expect(new Set(h.runner.identifiers())).toEqual(
      new Set(["AAA-1", "ZZZ-1", "ABC-2", "ABC-3", "ABC-4", "ABC-5"]),
    );
    const first = h.runner.calls.find((c) => c.issue.identifier === "AAA-1");
    expect(first?.prompt).toContain("AAA-1");
    expect(first?.attempt).toBeNull();
    expect(first?.workspacePath.startsWith(h.root)).toBe(true);
  });
});

describe("dispatch eligibility", () => {
  it("skips non-dispatchable, missing-label, terminal, and malformed issues", async () => {
    const ok = makeIssue({ id: "ok", identifier: "ABC-OK", labels: ["Bug"] });
    const notDispatchable = makeIssue({
      id: "nd",
      identifier: "ABC-ND",
      labels: ["bug"],
      dispatchable: false,
    });
    const missingLabel = makeIssue({ id: "ml", identifier: "ABC-ML", labels: [] });
    const terminal = makeIssue({
      id: "term",
      identifier: "ABC-TERM",
      labels: ["bug"],
      state: "Done",
    });
    const malformed = makeIssue({ id: "bad", identifier: "ABC-BAD", labels: ["bug"], title: "" });
    const h = await makeHarness({
      issues: [ok, notDispatchable, missingLabel, terminal, malformed],
      config: {
        requiredLabels: ["bug"],
        // Even if a tracker returns a terminal-state issue among the
        // "active" candidates, the orchestrator must exclude it.
        activeStates: ["Todo", "Done"],
      },
    });
    h.runner.holdAll = true;

    await h.orch.tick();
    await until(() => h.runner.calls.length === 1, "one dispatched");
    await flush();

    expect(h.runner.identifiers()).toEqual(["ABC-OK"]);
  });

  it("a blank configured required label matches no issue", async () => {
    const h = await makeHarness({
      issues: [makeIssue({ labels: ["bug"] })],
      config: { requiredLabels: ["  "] },
    });
    h.runner.holdAll = true;

    await h.orch.tick();
    await flush();

    expect(h.runner.calls).toHaveLength(0);
  });
});

describe("concurrency limits", () => {
  it("enforces the global slot limit", async () => {
    const h = await makeHarness({
      issues: [
        makeIssue({ id: "1", identifier: "ABC-1" }),
        makeIssue({ id: "2", identifier: "ABC-2" }),
        makeIssue({ id: "3", identifier: "ABC-3" }),
      ],
      config: { maxConcurrentAgents: 2 },
    });
    h.runner.holdAll = true;

    await h.orch.tick();
    await until(() => h.runner.calls.length === 2, "two dispatched");
    await flush();

    expect(h.runner.calls).toHaveLength(2);
    expect(h.orch.snapshot().running).toHaveLength(2);
  });

  it("enforces per-state limits independently of the global limit", async () => {
    const h = await makeHarness({
      issues: [
        makeIssue({ id: "1", identifier: "ABC-1", state: "Todo" }),
        makeIssue({ id: "2", identifier: "ABC-2", state: "Todo" }),
        makeIssue({ id: "3", identifier: "ABC-3", state: "In Progress" }),
      ],
      config: {
        maxConcurrentAgents: 10,
        maxConcurrentAgentsByState: new Map([["todo", 1]]),
      },
    });
    h.runner.holdAll = true;

    await h.orch.tick();
    await until(() => h.runner.calls.length === 2, "one per limited state");
    await flush();

    expect([...h.orch.claimed]).toEqual(["1", "3"]);
    expect(new Set(h.runner.identifiers())).toEqual(new Set(["ABC-1", "ABC-3"]));
  });
});

describe("worker exit and retries", () => {
  it("schedules a 1s continuation retry (attempt 1) after success and redispatches", async () => {
    const h = await makeHarness({ issues: [makeIssue()] });

    await h.orch.tick();
    await until(() => h.orch.retryAttempts.size === 1, "retry queued");

    const snap = h.orch.snapshot();
    expect(snap.retrying).toHaveLength(1);
    expect(snap.retrying[0]?.attempt).toBe(1);
    expect(snap.retrying[0]?.dueInMs).toBe(1000);
    expect(snap.retrying[0]?.error).toBeNull();
    expect(h.orch.completed.has("id-abc-1")).toBe(true);

    h.clock.advance(1000);
    await until(() => h.runner.calls.length === 2, "redispatched");
    expect(h.runner.calls[1]?.attempt).toBe(1);
    expect(h.runner.calls[1]?.prompt).toContain("attempt=1");
  });

  it("backs off 10s, 20s, then caps at maxRetryBackoffMs after failures", async () => {
    const h = await makeHarness({
      issues: [makeIssue()],
      config: { maxRetryBackoffMs: 25000 },
    });
    h.runner.outcomes.push(
      { status: "failed", error: "boom-1" },
      { status: "failed", error: "boom-2" },
      { status: "failed", error: "boom-3" },
    );

    await h.orch.tick();
    await until(() => h.orch.retryAttempts.size === 1, "first retry");
    let row = h.orch.snapshot().retrying[0];
    expect(row?.attempt).toBe(1);
    expect(row?.dueInMs).toBe(10000);
    expect(row?.error).toBe("boom-1");

    h.clock.advance(10000);
    await until(() => h.runner.calls.length === 2, "second attempt");
    expect(h.runner.calls[1]?.attempt).toBe(1);
    await until(
      () => h.orch.snapshot().retrying[0]?.attempt === 2,
      "second retry",
    );
    row = h.orch.snapshot().retrying[0];
    expect(row?.dueInMs).toBe(20000);
    expect(row?.error).toBe("boom-2");

    h.clock.advance(20000);
    await until(() => h.runner.calls.length === 3, "third attempt");
    expect(h.runner.calls[2]?.attempt).toBe(2);
    await until(
      () => h.orch.snapshot().retrying[0]?.attempt === 3,
      "third retry",
    );
    row = h.orch.snapshot().retrying[0];
    expect(row?.dueInMs).toBe(25000); // capped, not 40000
    expect(row?.error).toBe("boom-3");
  });

  it("releases the claim when a retry refresh finds the issue gone", async () => {
    const h = await makeHarness({ issues: [makeIssue()] });
    h.runner.outcomes.push({ status: "failed", error: "boom" });

    await h.orch.tick();
    await until(() => h.orch.retryAttempts.size === 1, "retry queued");
    expect(h.orch.claimed.has("id-abc-1")).toBe(true);

    h.tracker.issues.delete("id-abc-1");
    h.clock.advance(10000);
    await until(() => !h.orch.claimed.has("id-abc-1"), "claim released");

    expect(h.runner.calls).toHaveLength(1);
    expect(h.orch.retryAttempts.size).toBe(0);
  });

  it("cleans the workspace and releases when a retry refresh sees a terminal state", async () => {
    const issue = makeIssue();
    const h = await makeHarness({ issues: [issue] });
    h.runner.outcomes.push({ status: "failed", error: "boom" });

    await h.orch.tick();
    await until(() => h.orch.retryAttempts.size === 1, "retry queued");
    const wsPath = h.workspaces.pathFor(issue.identifier);
    expect(await exists(wsPath)).toBe(true);

    h.tracker.set({ ...issue, state: "Done" });
    h.clock.advance(10000);
    await until(() => !h.orch.claimed.has(issue.id), "claim released");

    expect(await exists(wsPath)).toBe(false);
    expect(h.runner.calls).toHaveLength(1);
  });

  it("requeues with 'no available orchestrator slots' when a retry fires but slots are full", async () => {
    const a = makeIssue({ id: "a", identifier: "ABC-A" });
    const b = makeIssue({ id: "b", identifier: "ABC-B" });
    const h = await makeHarness({
      issues: [a],
      config: { maxConcurrentAgents: 1 },
    });
    h.runner.outcomes.push({ status: "failed", error: "boom" });

    await h.orch.tick();
    await until(() => h.orch.retryAttempts.size === 1, "retry for A queued");

    // Occupy the only slot with B.
    h.tracker.set(b);
    h.runner.holdAll = true;
    await h.orch.tick();
    await until(() => h.runner.calls.length === 2, "B dispatched and held");

    h.clock.advance(10000);
    await until(
      () => h.orch.snapshot().retrying[0]?.error === "no available orchestrator slots",
      "A requeued for no slots",
    );
    const row = h.orch.snapshot().retrying[0];
    expect(row?.issueId).toBe("a");
    expect(row?.attempt).toBe(2);
    expect(row?.dueInMs).toBe(1000);
    expect(h.runner.calls).toHaveLength(2);
  });
});

describe("reconciliation", () => {
  it("updates the running snapshot for a still-active routable issue", async () => {
    const issue = makeIssue();
    const h = await makeHarness({ issues: [issue] });
    h.runner.holdAll = true;

    await h.orch.tick();
    await until(() => h.runner.calls.length === 1, "dispatched");

    h.tracker.set({ ...issue, state: "In Progress", title: "Renamed" });
    await h.orch.tick();
    await flush();

    const row = h.orch.snapshot().running[0];
    expect(row?.state).toBe("In Progress");
    expect(row?.title).toBe("Renamed");
    expect(h.runner.heldCount).toBe(1);
  });

  it("aborts, removes the workspace, and releases the claim on terminal state", async () => {
    const issue = makeIssue();
    const h = await makeHarness({ issues: [issue] });
    h.runner.holdAll = true;

    await h.orch.tick();
    await until(() => h.runner.calls.length === 1, "dispatched");
    const wsPath = h.workspaces.pathFor(issue.identifier);
    expect(await exists(wsPath)).toBe(true);

    h.tracker.set({ ...issue, state: "Done" });
    await h.orch.tick();
    await until(() => !h.orch.claimed.has(issue.id), "claim released");
    await flush();

    expect(await exists(wsPath)).toBe(false);
    expect(h.orch.snapshot().running).toHaveLength(0);
    expect(h.orch.retryAttempts.size).toBe(0);
    expect(h.runner.heldCount).toBe(0);
  });

  it("aborts without workspace cleanup on a non-active state", async () => {
    const issue = makeIssue();
    const h = await makeHarness({ issues: [issue] });
    h.runner.holdAll = true;

    await h.orch.tick();
    await until(() => h.runner.calls.length === 1, "dispatched");
    const wsPath = h.workspaces.pathFor(issue.identifier);

    h.tracker.set({ ...issue, state: "Blocked" });
    await h.orch.tick();
    await until(() => !h.orch.claimed.has(issue.id), "claim released");
    await flush();

    expect(await exists(wsPath)).toBe(true);
    expect(h.orch.retryAttempts.size).toBe(0);
    expect(h.orch.snapshot().running).toHaveLength(0);
  });

  it("aborts on stall timeout and schedules a backoff retry", async () => {
    const h = await makeHarness({
      issues: [makeIssue()],
      config: { codexStallTimeoutMs: 5000 },
    });
    h.runner.holdAll = true;

    await h.orch.tick();
    await until(() => h.runner.calls.length === 1, "dispatched");

    h.clock.advance(5001);
    await h.orch.tick();
    await until(() => h.orch.retryAttempts.size === 1, "stall retry queued");

    const row = h.orch.snapshot().retrying[0];
    expect(row?.attempt).toBe(1);
    expect(row?.dueInMs).toBe(10000);
    expect(row?.error).toContain("aborted");
    expect(h.orch.snapshot().running).toHaveLength(0);
  });
});

describe("agent events and snapshot", () => {
  it("accumulates token deltas without double counting and tracks rate limits", async () => {
    const h = await makeHarness({ issues: [makeIssue()] });
    h.runner.holdAll = true;

    await h.orch.tick();
    await until(() => h.runner.calls.length === 1, "dispatched");
    const input = h.runner.calls[0];
    expect(input).toBeDefined();
    if (!input) return;
    const ts = new Date(h.clock.now()).toISOString();
    const usage = (inputTokens: number, outputTokens: number, totalTokens: number) =>
      input.onEvent({
        event: "token_usage",
        timestamp: ts,
        threadId: "thread-1",
        turnId: "turn-2",
        usage: { inputTokens, outputTokens, totalTokens },
      });

    input.onEvent({ event: "turn_started", timestamp: ts, threadId: "thread-1", turnId: "turn-1" });
    input.onEvent({ event: "turn_started", timestamp: ts, threadId: "thread-1", turnId: "turn-2" });
    usage(100, 50, 150);
    usage(150, 75, 225);
    usage(150, 75, 225); // repeat: no delta, must not double count
    usage(120, 60, 180); // decrease (reset): clamped, no negative delta
    input.onEvent({
      event: "rate_limits",
      timestamp: ts,
      rateLimits: { primary: { usedPercent: 42 } },
    } as unknown as AgentRuntimeEvent);

    h.clock.advance(3000);
    const snap = h.orch.snapshot();
    expect(snap.totals.inputTokens).toBe(150);
    expect(snap.totals.outputTokens).toBe(75);
    expect(snap.totals.totalTokens).toBe(225);
    expect(snap.totals.secondsRunning).toBe(3);
    expect(snap.rateLimits).toEqual({ primary: { usedPercent: 42 } });

    const row = snap.running[0];
    expect(row?.turnCount).toBe(2);
    expect(row?.threadId).toBe("thread-1");
    expect(row?.turnId).toBe("turn-2");
    expect(row?.sessionId).toBe("thread-1-turn-2");
    expect(row?.lastEventAt).not.toBeNull();
    expect(row?.url).toBe("https://tracker.example/issues/ABC-1");
    expect(snap.claimed).toContain("id-abc-1");
  });
});

describe("config validation failures", () => {
  it("start() rejects with WorkflowError when the provider throws", async () => {
    const h = await makeHarness();
    h.state.throws = true;
    h.state.error = new Error("nope");

    await expect(h.orch.start()).rejects.toBeInstanceOf(WorkflowError);
    await expect(h.orch.start()).rejects.toMatchObject({ code: "invalid_config" });
  });

  it("tick still reconciles with the last good config when validation fails", async () => {
    const issue = makeIssue();
    const h = await makeHarness({ issues: [issue] });
    h.runner.holdAll = true;

    await h.orch.tick();
    await until(() => h.runner.calls.length === 1, "dispatched");
    const wsPath = h.workspaces.pathFor(issue.identifier);

    h.state.throws = true;
    h.tracker.set({ ...issue, state: "Done" });
    await h.orch.tick();
    await until(() => !h.orch.claimed.has(issue.id), "claim released");

    expect(await exists(wsPath)).toBe(false);
    expect(h.orch.snapshot().configError).toContain("bad config");
    expect(h.runner.calls).toHaveLength(1); // dispatch skipped
  });
});

describe("poll loop and refresh requests", () => {
  it("start() polls on the configured interval and stop() aborts workers", async () => {
    const h = await makeHarness({
      issues: [makeIssue()],
      config: { pollingIntervalMs: 1000 },
    });
    h.runner.holdAll = true;

    await h.orch.start();
    h.clock.advance(0);
    await until(() => h.runner.calls.length === 1, "immediate tick dispatched");
    const callsAfterFirstTick = h.tracker.byStatesCalls;

    h.clock.advance(1000);
    await until(
      () => h.tracker.byStatesCalls > callsAfterFirstTick,
      "second poll tick",
    );
    await flush();
    expect(h.runner.calls).toHaveLength(1); // no duplicate while running

    await h.orch.stop();
    await flush();
    expect(h.orch.snapshot().running).toHaveLength(0);
    expect(h.orch.claimed.size).toBe(0);
    expect(h.orch.retryAttempts.size).toBe(0);
  });

  it("requestPoll coalesces while a tick is in flight", async () => {
    const h = await makeHarness();
    let releaseGate: () => void = () => undefined;
    h.tracker.gateByStates = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });

    const tickPromise = h.orch.tick();
    await until(() => h.tracker.byStatesCalls === 1, "tick in flight");

    const result = h.orch.requestPoll();
    expect(result).toEqual({ queued: true, coalesced: true });

    h.tracker.gateByStates = null;
    releaseGate();
    await tickPromise;
    await until(() => h.tracker.byStatesCalls === 2, "queued tick ran");
  });
});
