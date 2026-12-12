import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, fetchState, refreshState } from "../api/client";
import type { SymphonyState } from "../api/types";

export const POLL_INTERVAL_MS = 3_000;

export type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "forbidden";

export interface SymphonyStateHook {
  /** Latest successfully fetched state; retained across transient poll errors. */
  data: SymphonyState | null;
  authStatus: AuthStatus;
  /** True until the first fetch settles. */
  isLoading: boolean;
  /** True while a manual refresh (POST /refresh + refetch) is in flight. */
  isRefreshing: boolean;
  /** Last poll/refresh error message, if any (stale-data banner). */
  error: string | null;
  /** When the currently shown data was fetched. */
  fetchedAt: Date | null;
  /** Re-fetch state now (no POST). Used by the error-state retry button. */
  reload: () => Promise<void>;
  /** POST /api/v1/refresh, then re-fetch. Used by the header Refresh button. */
  refreshNow: () => Promise<void>;
}

export function useSymphonyState(): SymphonyStateHook {
  const [data, setData] = useState<SymphonyState | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>("loading");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<Date | null>(null);

  const nextRequestId = useRef(0);
  const latestSettledRequestId = useRef(0);

  const load = useCallback(async (signal?: AbortSignal): Promise<void> => {
    const requestId = ++nextRequestId.current;
    // Only publish results in request order, even if polls and refreshes overlap.
    function acceptResult(): boolean {
      if (signal?.aborted || requestId <= latestSettledRequestId.current) return false;
      latestSettledRequestId.current = requestId;
      return true;
    }

    try {
      const state = await fetchState(signal);
      if (!acceptResult()) return;
      setData(state);
      setAuthStatus("authenticated");
      setError(null);
      setFetchedAt(new Date());
    } catch (err) {
      if ((err instanceof DOMException && err.name === "AbortError") || !acceptResult()) {
        return;
      }
      if (err instanceof ApiError && err.status === 401) {
        setAuthStatus("unauthenticated");
        return;
      }
      if (err instanceof ApiError && err.status === 403) {
        setAuthStatus("forbidden");
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load state");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);

    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void load();
    }, POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [load]);

  const reload = useCallback(async () => {
    await load();
  }, [load]);

  const refreshNow = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await refreshState();
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthStatus("unauthenticated");
      } else if (err instanceof ApiError && err.status === 403) {
        setAuthStatus("forbidden");
      } else {
        setError(err instanceof Error ? err.message : "Refresh failed");
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [load]);

  return {
    data,
    authStatus,
    isLoading: authStatus === "loading" && data === null && error === null,
    isRefreshing,
    error,
    fetchedAt,
    reload,
    refreshNow,
  };
}
