import { retryDueInSeconds, type SymphonyState } from "../api/types";
import { RetryingTable } from "../components/RetryingTable";
import { formatDueInSeconds } from "../lib/utils";
import { runHref } from "../router";

/** Queue (`/queue`): runs waiting in retry backoff. */
export function QueuePage({ state }: { state: SymphonyState }) {
  const now = new Date();
  const sortedRetrying = [...state.retrying]
    .map((entry) => ({ entry, dueIn: retryDueInSeconds(entry, now) }))
    .sort((a, b) => {
      if (a.dueIn === null && b.dueIn === null) return 0;
      if (a.dueIn === null) return 1;
      if (b.dueIn === null) return -1;
      return a.dueIn - b.dueIn;
    });
  const retrying = sortedRetrying.map(({ entry }) => entry);
  const nextDueIn = sortedRetrying.find(
    ({ dueIn }) => dueIn !== null,
  )?.dueIn;
  const nextDueLabel =
    typeof nextDueIn !== "number"
      ? null
      : nextDueIn <= 0
        ? "due now"
        : `next due in ${formatDueInSeconds(nextDueIn)}`;

  return (
    <>
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">
          Queue
        </h1>
        <p className="text-sm text-zinc-400 tabular-nums">
          {retrying.length}{" "}
          {retrying.length === 1 ? "run" : "runs"} in backoff
          {nextDueLabel ? ` · ${nextDueLabel}` : ""}
        </p>
      </div>
      <RetryingTable retrying={retrying} detailHref={runHref} />
    </>
  );
}
