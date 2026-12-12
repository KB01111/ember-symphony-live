import { describe, expect, it } from "vitest";
import type {
  RetryingEntry,
  RunningEntry,
  SymphonyState,
} from "../api/types";
import { findEntry } from "./RunDetailPage";

const runningEntry: RunningEntry = {
  issue_identifier: "ENG-123",
  title: "Fix the flaky test",
  state: "In Progress",
  session_id: "session-abc",
};

const retryingEntry: RetryingEntry = {
  issue_identifier: "ENG-456",
  attempt: 2,
  due_at: "2026-02-24T20:16:00Z",
  error: "agent crashed",
};

function makeState(overrides: Partial<SymphonyState> = {}): SymphonyState {
  return {
    running: [runningEntry],
    retrying: [retryingEntry],
    ...overrides,
  };
}

describe("findEntry", () => {
  it("finds a running entry by identifier", () => {
    const found = findEntry(makeState(), "ENG-123");

    expect(found).toEqual({ kind: "running", entry: runningEntry });
    if (found?.kind === "running") {
      expect(found.entry).toBe(runningEntry);
    }
  });

  it("finds a retrying entry by identifier", () => {
    const found = findEntry(makeState(), "ENG-456");

    expect(found).toEqual({ kind: "retrying", entry: retryingEntry });
    if (found?.kind === "retrying") {
      expect(found.entry).toBe(retryingEntry);
    }
  });

  it("prefers running when the identifier is in both lists", () => {
    const state = makeState({
      retrying: [{ ...retryingEntry, issue_identifier: "ENG-123" }],
    });

    expect(findEntry(state, "ENG-123")).toEqual({
      kind: "running",
      entry: runningEntry,
    });
  });

  it("returns null when the identifier is not present", () => {
    expect(findEntry(makeState(), "ENG-999")).toBeNull();
    expect(findEntry({ running: [], retrying: [] }, "ENG-123")).toBeNull();
  });

  it("matches case-sensitively", () => {
    expect(findEntry(makeState(), "eng-123")).toBeNull();
    expect(findEntry(makeState(), "Eng-456")).toBeNull();
    expect(findEntry(makeState(), "ENG-123")?.kind).toBe("running");
  });
});
