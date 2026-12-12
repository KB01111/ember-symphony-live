import type { SymphonyState } from "../api/types";
import { RetryingTable } from "../components/RetryingTable";
import { RunningTable } from "../components/RunningTable";
import { StatCards } from "../components/StatCards";
import { runHref } from "../router";

/** Overview (`/`): runtime summary + running/retrying previews. */
export function OverviewPage({ state }: { state: SymphonyState }) {
  const runningCount = state.counts?.running ?? state.running.length;
  const retryingCount = state.counts?.retrying ?? state.retrying.length;

  return (
    <>
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">
          Overview
        </h1>
        <p className="text-sm text-zinc-400 tabular-nums">
          {runningCount} active · {retryingCount} retrying · updated from
          latest snapshot
        </p>
      </div>
      <h2 className="sr-only">Runtime summary</h2>
      <StatCards state={state} />
      <RunningTable running={state.running} detailHref={runHref} />
      <RetryingTable retrying={state.retrying} detailHref={runHref} />
    </>
  );
}
