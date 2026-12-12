import { useEffect, useRef, useState } from "react";
import type { SymphonyState } from "../api/types";
import {
  diffSnapshots,
  MAX_ACTIVITY_EVENTS,
  type SessionActivityEvent,
} from "../lib/activity";

/**
 * Accumulates snapshot diffs for as long as this tab stays mounted.
 * Newest first, capped at MAX_ACTIVITY_EVENTS. The first snapshot only
 * sets the baseline (see lib/activity).
 */
export function useSessionActivity(
  data: SymphonyState | null,
  fetchedAt: Date | null,
): SessionActivityEvent[] {
  const prevRef = useRef<SymphonyState | null>(null);
  const [events, setEvents] = useState<SessionActivityEvent[]>([]);

  useEffect(() => {
    if (!data) return;
    const diffs = diffSnapshots(prevRef.current, data, fetchedAt ?? new Date());
    prevRef.current = data;
    if (diffs.length === 0) return;
    setEvents((current) => [...diffs, ...current].slice(0, MAX_ACTIVITY_EVENTS));
  }, [data, fetchedAt]);

  return events;
}
