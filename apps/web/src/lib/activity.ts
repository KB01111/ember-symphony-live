import type { SymphonyState } from "../api/types";

/**
 * Client-side session activity: the diff between consecutive polled
 * snapshots, observed since this tab loaded. The daemon exposes no run
 * history endpoint, so this feed is explicitly session-scoped — a reload
 * starts it empty, and the first snapshot is a baseline (it never claims
 * everything in it "appeared").
 */

export type ActivityKind =
  | "appeared"
  | "disappeared"
  | "attempt-changed"
  | "turn-changed";

export interface SessionActivityEvent {
  /** Stable key: kind + identifier + timestamp of observation. */
  id: string;
  at: string;
  kind: ActivityKind;
  identifier: string;
  summary: string;
}

interface EntrySnapshot {
  identifier: string;
  kind: "running" | "retrying";
  turnCount: number | null;
  attempt: number | null;
}

function snapshotEntries(state: SymphonyState): Map<string, EntrySnapshot> {
  const map = new Map<string, EntrySnapshot>();
  for (const entry of state.running) {
    if (!entry.issue_identifier) continue;
    map.set(entry.issue_identifier, {
      identifier: entry.issue_identifier,
      kind: "running",
      turnCount: entry.turn_count ?? null,
      attempt: null,
    });
  }
  for (const entry of state.retrying) {
    if (!entry.issue_identifier) continue;
    // A running entry wins if both lists somehow carry the same identifier.
    if (!map.has(entry.issue_identifier)) {
      map.set(entry.issue_identifier, {
        identifier: entry.issue_identifier,
        kind: "retrying",
        turnCount: null,
        attempt: entry.attempt ?? null,
      });
    }
  }
  return map;
}

function makeEvent(
  kind: ActivityKind,
  identifier: string,
  summary: string,
  at: Date,
): SessionActivityEvent {
  return {
    id: `${kind}:${identifier}:${at.toISOString()}`,
    at: at.toISOString(),
    kind,
    identifier,
    summary,
  };
}

/**
 * Diff two snapshots. Returns [] when `prev` is null (first snapshot is
 * the baseline) or when nothing changed — the common case, since polling
 * replaces state every few seconds even when the daemon is idle.
 */
export function diffSnapshots(
  prev: SymphonyState | null,
  next: SymphonyState,
  at: Date,
): SessionActivityEvent[] {
  if (!prev) return [];
  const prevMap = snapshotEntries(prev);
  const nextMap = snapshotEntries(next);
  const events: SessionActivityEvent[] = [];

  for (const [identifier, nextEntry] of nextMap) {
    const prevEntry = prevMap.get(identifier);
    if (!prevEntry) {
      events.push(
        makeEvent(
          "appeared",
          identifier,
          nextEntry.kind === "running"
            ? "started running"
            : `entered the retry queue${nextEntry.attempt != null ? ` (attempt ${nextEntry.attempt})` : ""}`,
          at,
        ),
      );
      continue;
    }
    if (prevEntry.kind !== nextEntry.kind) {
      events.push(
        makeEvent(
          "appeared",
          identifier,
          nextEntry.kind === "running" ? "started running" : "moved to the retry queue",
          at,
        ),
      );
      continue;
    }
    if (
      nextEntry.kind === "retrying" &&
      prevEntry.attempt !== nextEntry.attempt &&
      nextEntry.attempt != null
    ) {
      events.push(
        makeEvent(
          "attempt-changed",
          identifier,
          `retry attempt ${prevEntry.attempt ?? "—"} → ${nextEntry.attempt}`,
          at,
        ),
      );
    }
    if (
      nextEntry.kind === "running" &&
      prevEntry.turnCount !== nextEntry.turnCount &&
      nextEntry.turnCount != null
    ) {
      events.push(
        makeEvent(
          "turn-changed",
          identifier,
          `turn ${prevEntry.turnCount ?? "—"} → ${nextEntry.turnCount}`,
          at,
        ),
      );
    }
  }

  for (const identifier of prevMap.keys()) {
    if (!nextMap.has(identifier)) {
      events.push(
        makeEvent("disappeared", identifier, "left the active snapshot", at),
      );
    }
  }

  return events;
}

export const MAX_ACTIVITY_EVENTS = 100;
