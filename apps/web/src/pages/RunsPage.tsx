import { useRef, useState } from "react";
import {
  workspacePath,
  type RetryingEntry,
  type RunningEntry,
  type SymphonyState,
} from "../api/types";
import { Search } from "../components/icons";
import { RetryingTable } from "../components/RetryingTable";
import { RunningTable } from "../components/RunningTable";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { runHref } from "../router";

export type RunsKindFilter = "all" | "running" | "retrying";

/**
 * Pure filter for the Runs page: case-insensitive substring matching over
 * running identifiers, titles, states, session ids and workspace paths, and
 * retrying identifiers and errors. An empty (or whitespace-only) query
 * matches everything; `kind` restricts which lists are returned.
 */
export function filterRuns(
  state: SymphonyState,
  query: string,
  kind: RunsKindFilter,
): { running: RunningEntry[]; retrying: RetryingEntry[] } {
  const needle = query.trim().toLowerCase();
  const matches = (fields: Array<string | null | undefined>): boolean =>
    !needle ||
    fields.some((field) => field?.toLowerCase().includes(needle));

  return {
    running:
      kind === "all" || kind === "running"
        ? state.running.filter((entry) =>
            matches([
              entry.issue_identifier,
              entry.title,
              entry.state,
              entry.session_id,
              workspacePath(entry),
            ]),
          )
        : [],
    retrying:
      kind === "all" || kind === "retrying"
        ? state.retrying.filter((entry) =>
            matches([entry.issue_identifier, entry.error]),
          )
        : [],
  };
}

const KIND_OPTIONS: Array<{ value: RunsKindFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "running", label: "Running" },
  { value: "retrying", label: "Retrying" },
];

/** Runs (`/runs`): searchable/filterable list of active runs. */
export function RunsPage({ state }: { state: SymphonyState }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<RunsKindFilter>("all");
  const searchRef = useRef<HTMLInputElement>(null);

  const trimmedQuery = query.trim();
  const filtered = filterRuns(state, query, kind);
  const shownCount = filtered.running.length + filtered.retrying.length;
  const isFiltering = trimmedQuery.length > 0 || kind !== "all";
  const noMatches = trimmedQuery.length > 0 && shownCount === 0;
  const showRunning = kind === "all" || kind === "running";
  const showRetrying = kind === "all" || kind === "retrying";

  const clearSearch = () => {
    setQuery("");
    searchRef.current?.focus();
  };

  return (
    <>
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">
          Runs
        </h1>
        <p className="text-sm text-zinc-400 tabular-nums">
          {state.running.length} active · {state.retrying.length} retrying
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <div className="relative min-w-[200px] flex-1 sm:flex-none sm:w-64">
          <label htmlFor="runs-search" className="sr-only">
            Search runs by identifier, title, state, session, workspace, or
            error
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-400"
          />
          <input
            ref={searchRef}
            id="runs-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search runs…"
            className="h-8 w-full rounded-lg border border-line-strong bg-panel-raised pr-3 pl-9 text-sm text-zinc-100 placeholder:text-zinc-500 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:outline-none"
          />
        </div>

        <div
          role="group"
          aria-label="Filter runs by kind"
          className="flex flex-wrap items-center gap-2"
        >
          {KIND_OPTIONS.map((option) => (
            <Button
              key={option.value}
              size="sm"
              variant={kind === option.value ? "primary" : "secondary"}
              aria-pressed={kind === option.value}
              onClick={() => setKind(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </div>

      {noMatches ? (
        <Card>
          <CardContent className="px-0">
            <div className="px-6 py-10">
              <EmptyState
                bare
                icon={<Search aria-hidden="true" className="size-5" />}
                title="No runs match your search"
                text={`No running or retrying runs match "${trimmedQuery}". Try a different identifier, title, state, session, workspace, or error.`}
                action={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={clearSearch}
                  >
                    Clear search
                  </Button>
                }
              />
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          {showRunning && (
            <RunningTable running={filtered.running} detailHref={runHref} />
          )}
          {showRetrying && (
            <RetryingTable
              retrying={filtered.retrying}
              detailHref={runHref}
            />
          )}
        </>
      )}

      {isFiltering && !noMatches && (
        <p
          className="text-xs text-zinc-400 tabular-nums"
          aria-live="polite"
        >
          {shownCount} shown
        </p>
      )}
    </>
  );
}
