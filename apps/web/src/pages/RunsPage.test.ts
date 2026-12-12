import { describe, expect, it } from "vitest";
import type { SymphonyState } from "../api/types";
import { filterRuns } from "./RunsPage";

function makeState(): SymphonyState {
  return {
    running: [
      {
        issue_identifier: "ENG-101",
        title: "Fix login redirect",
        state: "In Progress",
        session_id: "sess-abc123",
        workspace_path: "/work/eng-101",
      },
      {
        issue_identifier: "ENG-202",
        title: "Add billing export",
        state: "Human Review",
        session_id: "sess-xyz789",
        workspace_path: "/work/eng-202",
      },
    ],
    retrying: [
      {
        issue_identifier: "ENG-303",
        attempt: 2,
        error: "Connection timed out",
      },
      {
        issue_identifier: "OPS-404",
        attempt: 1,
        error: "Rate limited by provider",
      },
    ],
  };
}

const runningIds = (state: ReturnType<typeof filterRuns>) =>
  state.running.map((entry) => entry.issue_identifier);
const retryingIds = (state: ReturnType<typeof filterRuns>) =>
  state.retrying.map((entry) => entry.issue_identifier);

describe("filterRuns", () => {
  it("matches everything for an empty query", () => {
    const result = filterRuns(makeState(), "", "all");
    expect(runningIds(result)).toEqual(["ENG-101", "ENG-202"]);
    expect(retryingIds(result)).toEqual(["ENG-303", "OPS-404"]);
  });

  it("matches everything for a whitespace-only query", () => {
    const result = filterRuns(makeState(), "   ", "all");
    expect(runningIds(result)).toEqual(["ENG-101", "ENG-202"]);
    expect(retryingIds(result)).toEqual(["ENG-303", "OPS-404"]);
  });

  it("matches running entries by issue identifier, case-insensitively", () => {
    const result = filterRuns(makeState(), "eng-101", "all");
    expect(runningIds(result)).toEqual(["ENG-101"]);
    expect(retryingIds(result)).toEqual([]);
  });

  it("matches running entries by title, case-insensitively", () => {
    expect(runningIds(filterRuns(makeState(), "BILLING", "all"))).toEqual([
      "ENG-202",
    ]);
    expect(runningIds(filterRuns(makeState(), "login", "all"))).toEqual([
      "ENG-101",
    ]);
  });

  it("matches running state, session id, and workspace path", () => {
    expect(runningIds(filterRuns(makeState(), "human review", "all"))).toEqual(
      ["ENG-202"],
    );
    expect(runningIds(filterRuns(makeState(), "sess-abc", "all"))).toEqual([
      "ENG-101",
    ]);
    expect(runningIds(filterRuns(makeState(), "/work/eng-202", "all"))).toEqual(
      ["ENG-202"],
    );
  });

  it("matches retrying entries by identifier and error", () => {
    expect(retryingIds(filterRuns(makeState(), "ops-404", "all"))).toEqual([
      "OPS-404",
    ]);
    expect(retryingIds(filterRuns(makeState(), "timed out", "all"))).toEqual([
      "ENG-303",
    ]);
    expect(runningIds(filterRuns(makeState(), "timed out", "all"))).toEqual(
      [],
    );
  });

  it("restricts results to the selected kind", () => {
    const runningOnly = filterRuns(makeState(), "", "running");
    expect(runningIds(runningOnly)).toEqual(["ENG-101", "ENG-202"]);
    expect(retryingIds(runningOnly)).toEqual([]);

    const retryingOnly = filterRuns(makeState(), "", "retrying");
    expect(runningIds(retryingOnly)).toEqual([]);
    expect(retryingIds(retryingOnly)).toEqual(["ENG-303", "OPS-404"]);
  });

  it("applies the kind restriction on top of a matching query", () => {
    // "eng" matches running ENG-101/ENG-202 and retrying ENG-303.
    const runningOnly = filterRuns(makeState(), "eng", "running");
    expect(runningIds(runningOnly)).toEqual(["ENG-101", "ENG-202"]);
    expect(retryingIds(runningOnly)).toEqual([]);

    const retryingOnly = filterRuns(makeState(), "eng", "retrying");
    expect(runningIds(retryingOnly)).toEqual([]);
    expect(retryingIds(retryingOnly)).toEqual(["ENG-303"]);
  });

  it("returns no matches when nothing contains the query", () => {
    const result = filterRuns(makeState(), "nope-not-present", "all");
    expect(result.running).toEqual([]);
    expect(result.retrying).toEqual([]);
  });
});
