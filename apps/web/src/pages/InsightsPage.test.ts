import { describe, expect, it } from "vitest";
import type { SymphonyState } from "../api/types";
import { computeInsights } from "./InsightsPage";

const NOW = new Date("2026-02-24T20:15:30Z");

describe("computeInsights", () => {
  it("returns zeroes and nulls for an empty state", () => {
    const state: SymphonyState = { running: [], retrying: [] };

    expect(computeInsights(state, NOW)).toEqual({
      runningCount: 0,
      retryingCount: 0,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      secondsRunning: null,
      meanTurns: null,
      maxTurns: null,
      longestRunning: null,
      mostRetried: null,
      stalledCount: 0,
      rateLimitSummary: null,
    });
  });

  it("derives mean/max turns, longest-running, most-retried, and stalled count", () => {
    const state: SymphonyState = {
      running: [
        {
          // Invalid timestamps are skipped for longest-running and stalled,
          // but a valid turn_count still contributes to mean/max.
          issue_identifier: "COMP-0",
          turn_count: 2,
          started_at: "not-a-date",
          last_event_at: "also-not-a-date",
        },
        {
          issue_identifier: "COMP-1",
          turn_count: 4,
          started_at: "2026-02-24T18:15:30Z",
          // 61s before NOW -> stalled.
          last_event_at: "2026-02-24T20:14:29Z",
        },
        {
          issue_identifier: "COMP-2",
          turn_count: 6,
          started_at: "2026-02-24T19:15:30Z",
          // 30s before NOW -> not stalled.
          last_event_at: "2026-02-24T20:15:00Z",
        },
        {
          // No turn_count or event: excluded from mean/max, stalled since start.
          issue_identifier: "COMP-3",
          started_at: "2026-02-24T19:45:30Z",
          last_event_at: null,
        },
        {
          // Exactly 60s before NOW is not >60s -> not stalled.
          issue_identifier: "COMP-4",
          started_at: "2026-02-24T20:00:30Z",
          last_codex_event_at: "2026-02-24T20:14:30Z",
        },
      ],
      retrying: [
        { issue_identifier: "COMP-8", attempt: 2 },
        { issue_identifier: "COMP-9", attempt: 5 },
        { issue_identifier: "COMP-10", attempt: null },
      ],
      codex_totals: {
        input_tokens: 1200,
        output_tokens: 300,
        total_tokens: 1500,
        seconds_running: 3661,
      },
      rate_limits: { primary: { used_percent: 42 } },
    };

    // Mean/max include COMP-0's 2 turns: (2 + 4 + 6) / 3 = 4, max = 6.
    expect(computeInsights(state, NOW)).toEqual({
      runningCount: 5,
      retryingCount: 3,
      inputTokens: 1200,
      outputTokens: 300,
      totalTokens: 1500,
      secondsRunning: 3661,
      meanTurns: 4,
      maxTurns: 6,
      longestRunning: {
        identifier: "COMP-1",
        startedAt: "2026-02-24T18:15:30Z",
      },
      mostRetried: { identifier: "COMP-9", attempt: 5 },
      stalledCount: 2,
      rateLimitSummary: "primary: 42% used",
    });
  });

  it("prefers server counts over array lengths when present", () => {
    const state: SymphonyState = {
      counts: { running: 99, retrying: 88 },
      running: [{ issue_identifier: "COMP-1", turn_count: 1 }],
      retrying: [{ issue_identifier: "COMP-2", attempt: 1 }],
    };

    const summary = computeInsights(state, NOW);

    expect(summary.runningCount).toBe(99);
    expect(summary.retryingCount).toBe(88);
  });

  it("keeps token and runtime fields null when codex_totals are absent or partial", () => {
    const withPerRunTokens: SymphonyState = {
      running: [
        {
          issue_identifier: "COMP-1",
          turn_count: 3,
          // Per-run tokens exist on the entry but must never be used:
          // the server only reports aggregate totals.
          tokens: { input_tokens: 999, output_tokens: 888, total_tokens: 1887 },
        },
      ],
      retrying: [],
      codex_totals: null,
    };

    const absent = computeInsights(withPerRunTokens, NOW);
    expect(absent.inputTokens).toBeNull();
    expect(absent.outputTokens).toBeNull();
    expect(absent.totalTokens).toBeNull();
    expect(absent.secondsRunning).toBeNull();

    const partial = computeInsights(
      {
        ...withPerRunTokens,
        codex_totals: { input_tokens: 10 },
      },
      NOW,
    );
    expect(partial.inputTokens).toBe(10);
    expect(partial.outputTokens).toBeNull();
    expect(partial.totalTokens).toBeNull();
    expect(partial.secondsRunning).toBeNull();
  });

  it("returns null mean/max when no running entry reports turn_count", () => {
    const state: SymphonyState = {
      running: [
        { issue_identifier: "COMP-1" },
        { issue_identifier: "COMP-2", turn_count: undefined },
      ],
      retrying: [],
    };

    const summary = computeInsights(state, NOW);

    expect(summary.meanTurns).toBeNull();
    expect(summary.maxTurns).toBeNull();
    expect(summary.longestRunning).toBeNull();
    expect(summary.mostRetried).toBeNull();
  });
});
