import { describe, expect, it } from "vitest";
import { normalizeState } from "./normalize";

/** Fixture copied from the real server shape (toStateResponse output). */
const serverPayload = {
  generated_at: "2026-01-01T00:06:00.000Z",
  counts: { running: 1, retrying: 1 },
  running: [
    {
      issue_id: "issue-1",
      identifier: "MT-1",
      title: "First issue",
      state: "In Progress",
      url: "https://github.com/o/r/issues/1",
      session_id: "thread-1-turn-1",
      thread_id: "thread-1",
      turn_id: "turn-1",
      turn_count: 2,
      started_at: "2026-01-01T00:00:00.000Z",
      last_codex_event_at: "2026-01-01T00:05:00.000Z",
      workspace_path: "/tmp/workspaces/MT-1",
    },
  ],
  retrying: [
    {
      issue_id: "issue-2",
      identifier: "MT-2",
      attempt: 3,
      due_in_ms: 30000,
      error: "no available orchestrator slots",
    },
  ],
  codex_totals: {
    input_tokens: 100,
    output_tokens: 50,
    total_tokens: 150,
    seconds_running: 12.5,
  },
  rate_limits: null,
  config_error: null,
  last_tick_at: "2026-01-01T00:06:00.000Z",
};

describe("normalizeState", () => {
  it("maps server identifier/url/last_codex_event_at to canonical fields", () => {
    const state = normalizeState(serverPayload);
    expect(state.running[0]?.issue_identifier).toBe("MT-1");
    expect(state.running[0]?.issue_url).toBe("https://github.com/o/r/issues/1");
    expect(state.running[0]?.last_event_at).toBe("2026-01-01T00:05:00.000Z");
    expect(state.running[0]?.thread_id).toBe("thread-1");
    expect(state.running[0]?.turn_id).toBe("turn-1");
    expect(state.retrying[0]?.issue_identifier).toBe("MT-2");
  });

  it("derives retrying due_at from generated_at + due_in_ms", () => {
    const state = normalizeState(serverPayload);
    expect(state.retrying[0]?.due_in_seconds).toBe(30);
    expect(state.retrying[0]?.due_at).toBe("2026-01-01T00:06:30.000Z");
  });

  it("preserves totals, counts, last_tick_at, and nulls", () => {
    const state = normalizeState(serverPayload);
    expect(state.codex_totals?.total_tokens).toBe(150);
    expect(state.counts).toEqual({ running: 1, retrying: 1 });
    expect(state.last_tick_at).toBe("2026-01-01T00:06:00.000Z");
    expect(state.config_error).toBeNull();
    expect(state.rate_limits).toBeNull();
  });

  it("tolerates missing arrays and null issue_id", () => {
    const state = normalizeState({ running: [{ identifier: "MT-9", issue_id: null }] });
    expect(state.running).toHaveLength(1);
    expect(state.running[0]?.issue_id).toBeNull();
    expect(state.running[0]?.issue_identifier).toBe("MT-9");
    expect(state.retrying).toEqual([]);
    expect(state.counts?.running).toBe(1);
  });

  it("accepts issue_identifier/issue_url/last_event_at spellings too", () => {
    const state = normalizeState({
      running: [
        {
          issue_identifier: "MT-3",
          issue_url: "https://example.test/3",
          last_event_at: "2026-01-01T01:00:00.000Z",
        },
      ],
    });
    expect(state.running[0]?.issue_identifier).toBe("MT-3");
    expect(state.running[0]?.issue_url).toBe("https://example.test/3");
    expect(state.running[0]?.last_event_at).toBe("2026-01-01T01:00:00.000Z");
  });

  it("handles empty/garbage input without throwing", () => {
    for (const input of [null, undefined, {}, "nope", 42]) {
      const state = normalizeState(input);
      expect(state.running).toEqual([]);
      expect(state.retrying).toEqual([]);
    }
  });
});
