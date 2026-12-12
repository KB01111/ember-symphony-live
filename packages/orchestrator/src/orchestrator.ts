import {
  renderPrompt,
  runHook,
  systemClock,
  WorkflowError,
  type AgentRunnerLike,
  type AgentRuntimeEvent,
  type Clock,
  type EffectiveConfig,
  type Issue,
  type Logger,
  type TrackerAdapter,
  type WorkspaceManager,
} from "@symphony/core";

/**
 * One validated workflow load: the typed effective config plus the prompt
 * template body from the same WORKFLOW.md revision (SPEC §4.1.2). The
 * `configProvider` dependency returns this pair so config and prompt are
 * always read from a single consistent snapshot.
 */
export interface WorkflowSnapshot {
  config: EffectiveConfig;
  promptTemplate: string;
}

export interface OrchestratorDeps {
  tracker: TrackerAdapter;
  workspaces: WorkspaceManager;
  agentRunner: AgentRunnerLike;
  configProvider: () => WorkflowSnapshot;
  logger: Logger;
  clock?: Clock;
  onEvent?: (issue: Issue, e: AgentRuntimeEvent) => void;
}

export interface RunningEntry {
  issue: Issue;
  identifier: string;
  attempt: number | null;
  startedAt: number;
  lastEventAt: number | null;
  sessionId: string | null;
  threadId: string | null;
  turnId: string | null;
  pid: number | null;
  turnCount: number;
  /** Last absolute token totals reported by the agent for this run. */
  lastReported: { input: number; output: number; total: number };
  abort: AbortController;
  promise: Promise<void>;
  workspacePath: string | null;
  /** Set when reconciliation aborts this run; exit then releases the claim. */
  abortedByReconcile: boolean;
  /** Set when reconciliation observed a terminal state (workspace cleanup). */
  terminalCleanup: boolean;
  cleanupDone: boolean;
  /** Set when the stall detector aborted this run; exit is a failure. */
  stalled: boolean;
}

export interface RetryEntry {
  issueId: string;
  attempt: number;
  identifier: string;
  error: string | null;
  dueAtMs: number;
  timer: unknown;
}

export interface RunningSnapshotRow {
  issueId: string;
  identifier: string;
  title: string;
  state: string;
  url: string | null;
  sessionId: string | null;
  threadId: string | null;
  turnId: string | null;
  turnCount: number;
  startedAt: string;
  lastEventAt: string | null;
  workspacePath: string | null;
}

export interface RetryingSnapshotRow {
  issueId: string;
  identifier: string;
  url: string | null;
  attempt: number;
  dueInMs: number;
  dueAt: string;
  error: string | null;
}

export interface OrchestratorTotals {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  secondsRunning: number;
}

export interface OrchestratorSnapshot {
  running: RunningSnapshotRow[];
  retrying: RetryingSnapshotRow[];
  claimed: string[];
  totals: OrchestratorTotals;
  /** Alias of `totals`, matching the SPEC §13.3 `codex_totals` naming. */
  codexTotals: OrchestratorTotals;
  rateLimits: unknown;
  configError: string | null;
  lastTickAt: number | null;
}

export interface PollRequestResult {
  queued: boolean;
  coalesced: boolean;
}

const CONTINUATION_PROMPT =
  "Continue working on this issue. Re-check its current state and requirements before proceeding; if it is complete, stop.";

/** Failure backoff (SPEC §8.4): `min(10000 * 2^(attempt-1), maxMs)`. */
export function retryDelayMs(attempt: number, maxMs: number): number {
  const exponent = Math.max(0, attempt - 1);
  return Math.min(10000 * 2 ** exponent, maxMs);
}

function normalizeState(state: string): string {
  return state.trim().toLowerCase();
}

function stateSet(states: string[]): Set<string> {
  return new Set(states.map(normalizeState));
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function priorityBucket(priority: number | null): number {
  return priority !== null &&
    Number.isInteger(priority) &&
    priority >= 1 &&
    priority <= 4
    ? priority
    : 99;
}

function createdAtMs(issue: Issue): number | null {
  if (issue.createdAt === null) return null;
  const parsed = Date.parse(issue.createdAt);
  return Number.isNaN(parsed) ? null : parsed;
}

/** Dispatch ordering (SPEC §8.2): priority 1..4, oldest created, identifier. */
function compareForDispatch(a: Issue, b: Issue): number {
  const byPriority = priorityBucket(a.priority) - priorityBucket(b.priority);
  if (byPriority !== 0) return byPriority;
  const aCreated = createdAtMs(a);
  const bCreated = createdAtMs(b);
  if (aCreated === null && bCreated !== null) return 1;
  if (aCreated !== null && bCreated === null) return -1;
  if (aCreated !== null && bCreated !== null && aCreated !== bCreated) {
    return aCreated - bCreated;
  }
  if (a.identifier === b.identifier) return 0;
  return a.identifier < b.identifier ? -1 : 1;
}

/**
 * Single authority for scheduling state (SPEC §7): polling, dispatch,
 * reconciliation, retries, and token/runtime accounting. All mutations go
 * through this class; worker outcomes are reported back via the internal
 * exit handling in `executeWorker`.
 */
export class Orchestrator {
  readonly running: Map<string, RunningEntry> = new Map();
  readonly claimed: Set<string> = new Set();
  readonly retryAttempts: Map<string, RetryEntry> = new Map();
  readonly completed: Set<string> = new Set();
  readonly totals = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    endedSeconds: 0,
  };
  lastRateLimits: unknown = null;
  readonly lastKnownIssues: Map<string, Issue> = new Map();
  lastConfigError: string | null = null;
  lastTickAt: number | null = null;

  private readonly deps: OrchestratorDeps;
  private readonly clock: Clock;
  private lastGoodSnapshot: WorkflowSnapshot | null = null;
  private pollTimer: unknown = null;
  /** True only after stop() is called; tick() may run standalone in tests. */
  private stopRequested = false;
  private ticking = false;
  private refreshQueued = false;

  constructor(deps: OrchestratorDeps) {
    this.deps = deps;
    this.clock = deps.clock ?? systemClock;
  }

  /**
   * Validate configuration, run startup terminal-workspace cleanup, then
   * start the poll loop (immediate tick, then every `pollingIntervalMs`,
   * re-reading config each time). Throws (wrapped as `WorkflowError`) when
   * the initial configuration cannot be loaded (SPEC §6.3/§16.1).
   */
  async start(): Promise<void> {
    let snapshot: WorkflowSnapshot;
    try {
      snapshot = this.deps.configProvider();
    } catch (err) {
      if (err instanceof WorkflowError) throw err;
      throw new WorkflowError(
        "invalid_config",
        `Invalid workflow configuration: ${errorMessage(err)}`,
      );
    }
    this.lastGoodSnapshot = snapshot;
    this.lastConfigError = null;
    this.stopRequested = false;

    // Startup terminal cleanup (SPEC §8.6): best-effort, never blocks start.
    try {
      const terminalIssues = await this.deps.tracker.fetchIssuesByStates(
        snapshot.config.terminalStates,
      );
      for (const issue of terminalIssues) {
        try {
          await this.deps.workspaces.remove(issue.identifier);
        } catch (err) {
          this.deps.logger.warn("startup_cleanup_remove_failed", {
            issue_id: issue.id,
            issue_identifier: issue.identifier,
            error: errorMessage(err),
          });
        }
      }
    } catch (err) {
      this.deps.logger.warn("startup_cleanup_failed", {
        error: errorMessage(err),
      });
    }

    this.schedulePoll(0);
  }

  /** Clear timers, abort all running workers, and await them best-effort. */
  async stop(): Promise<void> {
    this.stopRequested = true;
    if (this.pollTimer !== null) {
      this.clock.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    for (const entry of this.retryAttempts.values()) {
      this.clock.clearTimeout(entry.timer);
    }
    this.retryAttempts.clear();

    const entries = [...this.running.values()];
    for (const entry of entries) {
      entry.abort.abort();
    }
    if (entries.length > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settled = Promise.allSettled(entries.map((e) => e.promise));
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 5000);
        (timer as { unref?: () => void }).unref?.();
      });
      await Promise.race([settled.then(() => undefined), timeout]);
      if (timer !== undefined) clearTimeout(timer);
    }
    this.claimed.clear();
    this.retryAttempts.clear();
  }

  /**
   * Request an immediate poll tick. Rapid repeats are coalesced: while a
   * tick is in flight at most one extra tick is queued (SPEC §13.7.2).
   */
  requestPoll(): PollRequestResult {
    if (this.ticking) {
      this.refreshQueued = true;
      return { queued: true, coalesced: true };
    }
    void this.tick();
    return { queued: true, coalesced: false };
  }

  /**
   * One poll cycle (SPEC §8.1/§16.2): reconcile running issues, validate
   * configuration, fetch candidates, then dispatch while slots remain.
   * If a refresh was requested while this tick ran, run one more tick.
   */
  async tick(): Promise<void> {
    if (this.ticking) {
      this.refreshQueued = true;
      return;
    }
    this.ticking = true;
    try {
      do {
        this.refreshQueued = false;
        await this.tickOnce();
      } while (this.refreshQueued && !this.stopRequested);
    } finally {
      this.ticking = false;
    }
  }

  private async tickOnce(): Promise<void> {
    this.lastTickAt = this.clock.now();

    let snapshot: WorkflowSnapshot | null = null;
    let configError: string | null = null;
    try {
      snapshot = this.deps.configProvider();
    } catch (err) {
      configError = errorMessage(err);
    }
    if (snapshot !== null) {
      this.lastGoodSnapshot = snapshot;
      this.lastConfigError = null;
    } else {
      this.lastConfigError = configError;
    }

    // (1) Reconcile first, even when validation fails below. With no fresh
    // config, fall back to the last known good one (SPEC §6.2).
    const reconcileConfig =
      snapshot?.config ?? this.lastGoodSnapshot?.config ?? null;
    if (reconcileConfig !== null) {
      await this.reconcile(reconcileConfig);
    }

    // (2) Dispatch preflight validation: on failure skip dispatch only.
    if (snapshot === null) {
      this.deps.logger.error("orchestrator_config_invalid", {
        error: configError,
      });
      return;
    }
    const cfg = snapshot.config;

    // (3) Fetch candidates in active states.
    let candidates: Issue[];
    try {
      candidates =
        await this.deps.tracker.fetchIssuesByStates(cfg.activeStates);
    } catch (err) {
      this.deps.logger.warn("orchestrator_candidate_fetch_failed", {
        error: errorMessage(err),
      });
      return;
    }

    // (4) Sort and dispatch while slots remain.
    const sorted = [...candidates].sort(compareForDispatch);
    for (const issue of sorted) {
      if (this.stopRequested) break;
      if (this.running.size >= cfg.maxConcurrentAgents) break;
      this.dispatchOne(issue, snapshot, null);
    }
  }

  private schedulePoll(delayMs: number): void {
    if (this.stopRequested) return;
    if (this.pollTimer !== null) {
      this.clock.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.pollTimer = this.clock.setTimeout(() => {
      this.pollTimer = null;
      void this.pollStep();
    }, delayMs);
  }

  private async pollStep(): Promise<void> {
    await this.tick();
    if (this.stopRequested) return;
    let intervalMs =
      this.lastGoodSnapshot?.config.pollingIntervalMs ?? 30000;
    try {
      const snapshot = this.deps.configProvider();
      this.lastGoodSnapshot = snapshot;
      intervalMs = snapshot.config.pollingIntervalMs;
    } catch {
      // Keep the last known interval; tick() surfaces the config error.
    }
    this.schedulePoll(intervalMs);
  }

  /**
   * Reconciliation (SPEC §8.5/§16.3): Part A stall detection, Part B tracker
   * state refresh for running issues.
   */
  private async reconcile(cfg: EffectiveConfig): Promise<void> {
    const now = this.clock.now();

    // Part A: stall detection. Aborting here is handled by the worker exit
    // path as a failure (retry with backoff), not as a reconcile release.
    if (cfg.codexStallTimeoutMs > 0) {
      for (const entry of this.running.values()) {
        const anchor = entry.lastEventAt ?? entry.startedAt;
        if (now - anchor > cfg.codexStallTimeoutMs) {
          entry.stalled = true;
          this.deps.logger.warn("worker_stalled", {
            issue_id: entry.issue.id,
            issue_identifier: entry.identifier,
            session_id: entry.sessionId,
            elapsed_ms: now - anchor,
          });
          entry.abort.abort();
        }
      }
    }

    // Part B: refresh tracker states for running issues.
    const runningIds = [...this.running.keys()];
    if (runningIds.length === 0) return;
    let refreshed: Issue[];
    try {
      refreshed = await this.deps.tracker.fetchIssuesByIds(runningIds);
    } catch (err) {
      // Keep workers running; retry next tick (SPEC §8.5).
      this.deps.logger.warn("orchestrator_reconcile_refresh_failed", {
        error: errorMessage(err),
      });
      return;
    }
    const byId = new Map(refreshed.map((i) => [i.id, i]));
    const active = stateSet(cfg.activeStates);
    const terminal = stateSet(cfg.terminalStates);

    for (const entry of [...this.running.values()]) {
      if (this.running.get(entry.issue.id) !== entry) continue;
      if (entry.abort.signal.aborted) continue; // stalled/stopping already
      const fresh = byId.get(entry.issue.id);
      if (!fresh) {
        entry.abortedByReconcile = true;
        entry.abort.abort();
        this.deps.logger.info("worker_stopped_missing", {
          issue_id: entry.issue.id,
          issue_identifier: entry.identifier,
        });
      } else if (terminal.has(normalizeState(fresh.state))) {
        entry.abortedByReconcile = true;
        entry.terminalCleanup = true;
        entry.issue = fresh;
        this.lastKnownIssues.set(fresh.id, fresh);
        entry.abort.abort();
        this.deps.logger.info("worker_stopped_terminal", {
          issue_id: fresh.id,
          issue_identifier: fresh.identifier,
          state: fresh.state,
        });
      } else if (
        active.has(normalizeState(fresh.state)) &&
        this.isRoutable(fresh, cfg)
      ) {
        entry.issue = fresh;
        this.lastKnownIssues.set(fresh.id, fresh);
      } else {
        entry.abortedByReconcile = true;
        entry.abort.abort();
        this.deps.logger.info("worker_stopped_ineligible", {
          issue_id: fresh.id,
          issue_identifier: fresh.identifier,
          state: fresh.state,
        });
      }
    }
  }

  private isActive(issue: Issue, cfg: EffectiveConfig): boolean {
    return stateSet(cfg.activeStates).has(normalizeState(issue.state));
  }

  private isTerminal(issue: Issue, cfg: EffectiveConfig): boolean {
    return stateSet(cfg.terminalStates).has(normalizeState(issue.state));
  }

  private hasRequiredLabels(issue: Issue, cfg: EffectiveConfig): boolean {
    const labels = new Set(
      (issue.labels ?? []).map((l) => l.trim().toLowerCase()).filter((l) => l !== ""),
    );
    for (const required of cfg.requiredLabels ?? []) {
      const normalized = required.trim().toLowerCase();
      if (normalized === "") return false; // blank configured label matches nothing
      if (!labels.has(normalized)) return false;
    }
    return true;
  }

  /** Routable = adapter dispatchable + required labels (SPEC §8.2). */
  private isRoutable(issue: Issue, cfg: EffectiveConfig): boolean {
    return issue.dispatchable === true && this.hasRequiredLabels(issue, cfg);
  }

  private isActiveRoutable(issue: Issue, cfg: EffectiveConfig): boolean {
    return this.isActive(issue, cfg) && this.isRoutable(issue, cfg);
  }

  /** Full dispatch eligibility (SPEC §8.2), excluding concurrency slots. */
  private isDispatchable(issue: Issue, cfg: EffectiveConfig): boolean {
    if (!issue.id?.trim() || !issue.identifier?.trim() || !issue.title?.trim()) {
      return false;
    }
    if (!issue.state?.trim()) return false;
    if (!this.isActive(issue, cfg)) return false;
    if (this.isTerminal(issue, cfg)) return false;
    if (!this.isRoutable(issue, cfg)) return false;
    if (this.running.has(issue.id)) return false;
    if (this.claimed.has(issue.id)) return false;
    return true;
  }

  private hasAvailableSlot(issue: Issue, cfg: EffectiveConfig): boolean {
    if (this.running.size >= cfg.maxConcurrentAgents) return false;
    const state = normalizeState(issue.state);
    const limit =
      cfg.maxConcurrentAgentsByState.get(state) ?? cfg.maxConcurrentAgents;
    let count = 0;
    for (const entry of this.running.values()) {
      if (normalizeState(entry.issue.state) === state) count++;
    }
    return count < limit;
  }

  /**
   * Claim and launch one worker. Returns false (no claim taken) when the
   * issue is ineligible or no slot is available. The worker runs
   * fire-and-forget; its exit handling drives retry scheduling.
   */
  private dispatchOne(
    issue: Issue,
    snapshot: WorkflowSnapshot,
    attempt: number | null,
  ): boolean {
    if (this.stopRequested) return false;
    const cfg = snapshot.config;
    if (!this.isDispatchable(issue, cfg)) return false;
    if (!this.hasAvailableSlot(issue, cfg)) return false;

    const existingRetry = this.retryAttempts.get(issue.id);
    if (existingRetry) {
      this.clock.clearTimeout(existingRetry.timer);
      this.retryAttempts.delete(issue.id);
    }
    this.claimed.add(issue.id);
    this.lastKnownIssues.set(issue.id, issue);
    this.deps.logger.info("issue_dispatched", {
      issue_id: issue.id,
      issue_identifier: issue.identifier,
      attempt,
    });
    void this.startWorker(issue, attempt, snapshot);
    return true;
  }

  private startWorker(
    issue: Issue,
    attempt: number | null,
    snapshot: WorkflowSnapshot,
  ): Promise<void> {
    const entry: RunningEntry = {
      issue,
      identifier: issue.identifier,
      attempt,
      startedAt: this.clock.now(),
      lastEventAt: null,
      sessionId: null,
      threadId: null,
      turnId: null,
      pid: null,
      turnCount: 0,
      lastReported: { input: 0, output: 0, total: 0 },
      abort: new AbortController(),
      promise: Promise.resolve(),
      workspacePath: null,
      abortedByReconcile: false,
      terminalCleanup: false,
      cleanupDone: false,
      stalled: false,
    };
    this.running.set(issue.id, entry);
    const promise = this.executeWorker(entry, snapshot).catch((err) => {
      // executeWorker handles its own failures; this is a safety net so a
      // fire-and-forget worker can never surface as unhandled rejection.
      this.deps.logger.error("worker_unexpected_error", {
        issue_id: issue.id,
        issue_identifier: issue.identifier,
        error: errorMessage(err),
      });
    });
    entry.promise = promise;
    return promise;
  }

  private async executeWorker(
    entry: RunningEntry,
    snapshot: WorkflowSnapshot,
  ): Promise<void> {
    const issue = entry.issue;
    const cfg = snapshot.config;
    let outcome: { status: "succeeded" | "failed"; error?: string } = {
      status: "failed",
      error: "worker did not run",
    };
    let workspacePath: string | null = null;

    try {
      const ws = await this.deps.workspaces.ensure(issue.identifier);
      workspacePath = ws.path;
      entry.workspacePath = ws.path;

      const prompt = renderPrompt(snapshot.promptTemplate, {
        issue,
        attempt: entry.attempt,
      });

      if (cfg.hooks.beforeRun) {
        const result = await runHook(cfg.hooks.beforeRun, workspacePath, {
          timeoutMs: cfg.hooks.timeoutMs,
          identifier: issue.identifier,
          issueId: issue.id,
          logger: this.deps.logger,
        });
        if (!result.ok) {
          throw new Error(
            `before_run hook failed: ${result.error ?? "unknown error"}`,
          );
        }
      }

      const result = await this.deps.agentRunner.runAttempt({
        issue,
        attempt: entry.attempt,
        workspacePath,
        prompt,
        continuationPrompt: CONTINUATION_PROMPT,
        config: cfg,
        onEvent: (e) => this.handleAgentEvent(entry, e),
        shouldContinue: async () => {
          let fresh: Issue[] | null;
          try {
            fresh = await this.deps.tracker.fetchIssuesByIds([issue.id]);
          } catch {
            return false;
          }
          const found = fresh.find((i) => i.id === issue.id);
          return (
            found !== undefined &&
            this.isActiveRoutable(found, cfg)
          );
        },
        signal: entry.abort.signal,
      });
      outcome =
        result.status === "succeeded"
          ? { status: "succeeded" }
          : {
              status: "failed",
              error: result.error ?? "agent run failed",
            };
    } catch (err) {
      outcome = { status: "failed", error: errorMessage(err) };
    }

    // after_run hook: logged and ignored on failure (SPEC §9.4).
    if (workspacePath !== null && cfg.hooks.afterRun) {
      try {
        const result = await runHook(cfg.hooks.afterRun, workspacePath, {
          timeoutMs: cfg.hooks.timeoutMs,
          identifier: issue.identifier,
          issueId: issue.id,
          logger: this.deps.logger,
        });
        if (!result.ok) {
          this.deps.logger.warn("after_run_hook_failed", {
            issue_id: issue.id,
            issue_identifier: issue.identifier,
            error: result.error,
          });
        }
      } catch (err) {
        this.deps.logger.warn("after_run_hook_failed", {
          issue_id: issue.id,
          issue_identifier: issue.identifier,
          error: errorMessage(err),
        });
      }
    }

    const elapsedMs = Math.max(0, this.clock.now() - entry.startedAt);
    this.totals.endedSeconds += elapsedMs / 1000;
    if (this.running.get(issue.id) === entry) {
      this.running.delete(issue.id);
    }

    // Terminal cleanup happens exactly once, on worker exit.
    if (entry.terminalCleanup && !entry.cleanupDone) {
      entry.cleanupDone = true;
      try {
        await this.deps.workspaces.remove(entry.identifier);
      } catch (err) {
        this.deps.logger.warn("workspace_remove_failed", {
          issue_id: issue.id,
          issue_identifier: entry.identifier,
          error: errorMessage(err),
        });
      }
    }

    // Worker exit handling (SPEC §16.6).
    if (entry.abortedByReconcile || this.stopRequested) {
      this.claimed.delete(issue.id);
      return;
    }
    if (entry.stalled) {
      outcome = {
        status: "failed",
        error: outcome.error ?? "worker stalled",
      };
    }
    if (outcome.status === "succeeded") {
      this.completed.add(issue.id);
      this.scheduleRetry(issue.id, entry.identifier, 1, 1000, null);
      this.deps.logger.info("worker_exited", {
        issue_id: issue.id,
        issue_identifier: entry.identifier,
        session_id: entry.sessionId,
        outcome: "succeeded",
      });
    } else {
      const nextAttempt = (entry.attempt ?? 0) + 1;
      const delay = retryDelayMs(nextAttempt, cfg.maxRetryBackoffMs);
      const error = outcome.error ?? "worker failed";
      this.scheduleRetry(issue.id, entry.identifier, nextAttempt, delay, error);
      this.deps.logger.warn("worker_exited_retrying", {
        issue_id: issue.id,
        issue_identifier: entry.identifier,
        session_id: entry.sessionId,
        outcome: "failed",
        attempt: nextAttempt,
        delay_ms: delay,
        error,
      });
    }
  }

  private handleAgentEvent(entry: RunningEntry, e: AgentRuntimeEvent): void {
    entry.lastEventAt = this.clock.now();
    if (e.threadId) entry.threadId = e.threadId;
    if (e.turnId) entry.turnId = e.turnId;
    if (typeof e.pid === "number") entry.pid = e.pid;
    if (e.sessionId) {
      entry.sessionId = e.sessionId;
    } else if (entry.threadId && entry.turnId) {
      entry.sessionId = `${entry.threadId}-${entry.turnId}`;
    }
    if (e.event === "turn_started") {
      entry.turnCount += 1;
    }

    // Absolute usage totals: add only the delta vs last reported (SPEC §13.5).
    if (e.usage) {
      this.applyUsageDelta(entry, "input", e.usage.inputTokens, "inputTokens");
      this.applyUsageDelta(entry, "output", e.usage.outputTokens, "outputTokens");
      this.applyUsageDelta(entry, "total", e.usage.totalTokens, "totalTokens");
    }

    // Rate-limit payloads ride on otherwise-untyped event fields.
    const record = e as unknown as Record<string, unknown>;
    if (record["rateLimits"] !== undefined) {
      this.lastRateLimits = record["rateLimits"];
    } else if (record["rate_limits"] !== undefined) {
      this.lastRateLimits = record["rate_limits"];
    } else if (
      e.event === "rate_limits" ||
      e.event.includes("rate_limit")
    ) {
      this.lastRateLimits =
        record["payload"] ?? record["data"] ?? record;
    }

    if (this.deps.onEvent) {
      try {
        this.deps.onEvent(entry.issue, e);
      } catch (err) {
        this.deps.logger.warn("orchestrator_event_handler_failed", {
          issue_id: entry.issue.id,
          issue_identifier: entry.identifier,
          error: errorMessage(err),
        });
      }
    }
  }

  private applyUsageDelta(
    entry: RunningEntry,
    field: "input" | "output" | "total",
    value: number | undefined,
    totalsKey: "inputTokens" | "outputTokens" | "totalTokens",
  ): void {
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    const delta = value - entry.lastReported[field];
    if (delta > 0) this.totals[totalsKey] += delta;
    entry.lastReported[field] = value;
  }

  /**
   * Schedule (or reschedule) a retry. Any existing timer for the issue is
   * cancelled first; the issue stays claimed while queued (SPEC §8.4).
   */
  private scheduleRetry(
    issueId: string,
    identifier: string,
    attempt: number,
    delayMs: number,
    error: string | null,
  ): void {
    const existing = this.retryAttempts.get(issueId);
    if (existing) {
      this.clock.clearTimeout(existing.timer);
      this.retryAttempts.delete(issueId);
    }
    this.claimed.add(issueId);
    const dueAtMs = this.clock.now() + delayMs;
    const timer = this.clock.setTimeout(() => {
      void this.onRetryTimer(issueId);
    }, delayMs);
    this.retryAttempts.set(issueId, {
      issueId,
      attempt,
      identifier,
      error,
      dueAtMs,
      timer,
    });
  }

  private async onRetryTimer(issueId: string): Promise<void> {
    const entry = this.retryAttempts.get(issueId);
    if (!entry) return;
    this.retryAttempts.delete(issueId);
    if (this.stopRequested) {
      this.claimed.delete(issueId);
      return;
    }

    let snapshot: WorkflowSnapshot | null = null;
    try {
      snapshot = this.deps.configProvider();
      this.lastGoodSnapshot = snapshot;
      this.lastConfigError = null;
    } catch (err) {
      this.lastConfigError = errorMessage(err);
      this.deps.logger.error("orchestrator_config_invalid", {
        issue_id: issueId,
        issue_identifier: entry.identifier,
        error: this.lastConfigError,
      });
    }
    const cfg = snapshot?.config ?? this.lastGoodSnapshot?.config ?? null;

    let refreshed: Issue[] | null;
    try {
      refreshed = await this.deps.tracker.fetchIssuesByIds([issueId]);
    } catch (err) {
      refreshed = null;
      this.deps.logger.warn("retry_refresh_failed", {
        issue_id: issueId,
        issue_identifier: entry.identifier,
        error: errorMessage(err),
      });
    }
    if (refreshed === null) {
      // Refresh failed: back off and try again (SPEC §16.6).
      const nextAttempt = entry.attempt + 1;
      const maxMs = cfg?.maxRetryBackoffMs ?? 300000;
      this.scheduleRetry(
        issueId,
        entry.identifier,
        nextAttempt,
        retryDelayMs(nextAttempt, maxMs),
        "retry refresh failed",
      );
      return;
    }

    const issue = refreshed.find((i) => i.id === issueId);
    if (!issue) {
      this.claimed.delete(issueId);
      return;
    }
    this.lastKnownIssues.set(issueId, issue);

    if (cfg === null) {
      const nextAttempt = entry.attempt + 1;
      this.scheduleRetry(
        issueId,
        issue.identifier,
        nextAttempt,
        1000,
        "config unavailable",
      );
      return;
    }

    if (this.isTerminal(issue, cfg)) {
      try {
        await this.deps.workspaces.remove(issue.identifier);
      } catch (err) {
        this.deps.logger.warn("workspace_remove_failed", {
          issue_id: issueId,
          issue_identifier: issue.identifier,
          error: errorMessage(err),
        });
      }
      this.claimed.delete(issueId);
      return;
    }

    if (!this.isActiveRoutable(issue, cfg)) {
      this.claimed.delete(issueId);
      return;
    }

    if (snapshot === null || !this.hasAvailableSlot(issue, cfg)) {
      this.scheduleRetry(
        issueId,
        issue.identifier,
        entry.attempt + 1,
        1000,
        "no available orchestrator slots",
      );
      return;
    }

    // Release the retry claim so dispatchOne's eligibility check passes;
    // dispatchOne re-claims immediately.
    this.claimed.delete(issueId);
    if (!this.dispatchOne(issue, snapshot, entry.attempt)) {
      if (this.isActiveRoutable(issue, cfg) && !this.running.has(issueId)) {
        this.scheduleRetry(
          issueId,
          issue.identifier,
          entry.attempt + 1,
          1000,
          "no available orchestrator slots",
        );
      } else {
        this.claimed.delete(issueId);
      }
    }
  }

  /** Synchronous runtime snapshot (SPEC §13.3). */
  snapshot(): OrchestratorSnapshot {
    const now = this.clock.now();
    const running: RunningSnapshotRow[] = [...this.running.values()].map(
      (entry) => ({
        issueId: entry.issue.id,
        identifier: entry.identifier,
        title: entry.issue.title,
        state: entry.issue.state,
        url: entry.issue.url ?? null,
        sessionId: entry.sessionId,
        threadId: entry.threadId,
        turnId: entry.turnId,
        turnCount: entry.turnCount,
        startedAt: new Date(entry.startedAt).toISOString(),
        lastEventAt:
          entry.lastEventAt === null
            ? null
            : new Date(entry.lastEventAt).toISOString(),
        workspacePath: entry.workspacePath,
      }),
    );
    const retrying: RetryingSnapshotRow[] = [
      ...this.retryAttempts.values(),
    ].map((entry) => ({
      issueId: entry.issueId,
      identifier: entry.identifier,
      url: this.lastKnownIssues.get(entry.issueId)?.url ?? null,
      attempt: entry.attempt,
      dueInMs: Math.max(0, entry.dueAtMs - now),
      dueAt: new Date(entry.dueAtMs).toISOString(),
      error: entry.error,
    }));
    let liveSeconds = 0;
    for (const entry of this.running.values()) {
      liveSeconds += Math.max(0, now - entry.startedAt) / 1000;
    }
    const totals: OrchestratorTotals = {
      inputTokens: this.totals.inputTokens,
      outputTokens: this.totals.outputTokens,
      totalTokens: this.totals.totalTokens,
      secondsRunning: this.totals.endedSeconds + liveSeconds,
    };
    return {
      running,
      retrying,
      claimed: [...this.claimed],
      totals,
      codexTotals: totals,
      rateLimits: this.lastRateLimits,
      configError: this.lastConfigError,
      lastTickAt: this.lastTickAt,
    };
  }
}
