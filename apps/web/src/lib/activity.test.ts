import { describe, expect, it } from "vitest";
import { diffSnapshots } from "./activity";
import type { RunningEntry, RetryingEntry, SymphonyState } from "../api/types";

function state(
  running: RunningEntry[] = [],
  retrying: RetryingEntry[] = [],
): SymphonyState {
  return { running, retrying };
}

const at = new Date("2026-01-01T00:10:00.000Z");

describe("diffSnapshots", () => {
  it("treats the first snapshot as a baseline (no events)", () => {
    const next = state([{ issue_identifier: "MT-1", turn_count: 1 }]);
    expect(diffSnapshots(null, next, at)).toEqual([]);
  });

  it("reports appeared / disappeared", () => {
    const prev = state([{ issue_identifier: "MT-1", turn_count: 1 }]);
    const next = state([{ issue_identifier: "MT-2", turn_count: 0 }]);
    const events = diffSnapshots(prev, next, at);
    expect(events.map((e) => [e.kind, e.identifier])).toEqual([
      ["appeared", "MT-2"],
      ["disappeared", "MT-1"],
    ]);
  });

  it("reports turn advancement for running entries", () => {
    const prev = state([{ issue_identifier: "MT-1", turn_count: 2 }]);
    const next = state([{ issue_identifier: "MT-1", turn_count: 3 }]);
    const events = diffSnapshots(prev, next, at);
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe("turn-changed");
    expect(events[0]?.summary).toContain("2 → 3");
  });

  it("reports attempt changes for retrying entries", () => {
    const prev = state([], [{ issue_identifier: "MT-1", attempt: 2 }]);
    const next = state([], [{ issue_identifier: "MT-1", attempt: 3 }]);
    const events = diffSnapshots(prev, next, at);
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe("attempt-changed");
  });

  it("reports a kind transition (retrying -> running)", () => {
    const prev = state([], [{ issue_identifier: "MT-1", attempt: 1 }]);
    const next = state([{ issue_identifier: "MT-1", turn_count: 0 }]);
    const events = diffSnapshots(prev, next, at);
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe("appeared");
    expect(events[0]?.summary).toContain("started running");
  });

  it("is empty when nothing changed", () => {
    const prev = state(
      [{ issue_identifier: "MT-1", turn_count: 2 }],
      [{ issue_identifier: "MT-2", attempt: 1 }],
    );
    const next = state(
      [{ issue_identifier: "MT-1", turn_count: 2 }],
      [{ issue_identifier: "MT-2", attempt: 1 }],
    );
    expect(diffSnapshots(prev, next, at)).toEqual([]);
  });
});
