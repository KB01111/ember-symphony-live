// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { fetchState } from "../api/client";
import type { SymphonyState } from "../api/types";
import { useSessionActivity } from "./useSessionActivity";
import { POLL_INTERVAL_MS, useSymphonyState } from "./useSymphonyState";

vi.mock("../api/client", { spy: true });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

function snapshot(turnCount: number, sessionId: string): SymphonyState {
  return {
    running: [{ issue_identifier: "MT-1", session_id: sessionId, turn_count: turnCount }],
    retrying: [],
  };
}

it("ignores an older poll that resolves after a newer run becomes the activity baseline", async () => {
  vi.useFakeTimers();
  let resolveOlderPoll!: (state: SymphonyState) => void;
  vi.mocked(fetchState)
    .mockResolvedValueOnce(snapshot(5, "first"))
    .mockReturnValueOnce(new Promise((resolve) => { resolveOlderPoll = resolve; }))
    .mockResolvedValueOnce(snapshot(1, "second"))
    .mockResolvedValueOnce(snapshot(2, "second"));

  const { result } = renderHook(() => {
    const { data, fetchedAt, reload } = useSymphonyState();
    return { events: useSessionActivity(data, fetchedAt), reload };
  });
  await act(async () => {});
  expect(result.current.events).toEqual([]);

  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS); });
  expect(fetchState).toHaveBeenCalledTimes(2);
  await act(() => result.current.reload());
  expect(result.current.events.map((event) => event.summary)).toEqual(["turn 5 → 1"]);

  await act(async () => { resolveOlderPoll(snapshot(6, "first")); });
  expect(result.current.events.map((event) => event.summary)).toEqual(["turn 5 → 1"]);

  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS); });
  expect(result.current.events.map((event) => event.summary)).toEqual([
    "turn 1 → 2",
    "turn 5 → 1",
  ]);
});
