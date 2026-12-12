import type { SessionActivityEvent } from "../lib/activity";
import { Activity, ChevronRight, Play, RotateCcw } from "../components/icons";
import { NavLink } from "../components/NavLink";
import { Card } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { formatAbsoluteTime, formatRelativeTime } from "../lib/utils";
import { runHref } from "../router";

function ActivityIcon({ kind }: { kind: SessionActivityEvent["kind"] }) {
  const className = "mt-0.5 size-4 shrink-0 text-zinc-400";
  switch (kind) {
    case "appeared":
      return <Play aria-hidden="true" className={className} />;
    case "disappeared":
      return <ChevronRight aria-hidden="true" className={className} />;
    case "attempt-changed":
      return <RotateCcw aria-hidden="true" className={className} />;
    case "turn-changed":
      return <Activity aria-hidden="true" className={className} />;
  }
}

/** Activity (`/activity`): changes observed since this tab loaded. */
export function ActivityPage({ events }: { events: SessionActivityEvent[] }) {
  return (
    <>
      <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Activity</h1>
      <p className="text-sm text-zinc-400">
        Changes observed since this tab loaded. Reloading starts empty — the daemon
        keeps no run history.
      </p>

      {events.length === 0 ? (
        <Card>
          <EmptyState
            bare
            icon={<Activity aria-hidden="true" className="size-5" />}
            title="No changes observed yet"
            text="Runs appearing, finishing, advancing turns, or changing retry attempts will show up here while this tab stays open."
          />
        </Card>
      ) : (
        <Card>
          <ol className="divide-y divide-line">
            {events.map((event) => (
              <li
                key={event.id}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row"
              >
                <span
                  className="w-28 shrink-0 font-mono text-xs text-zinc-400 tabular-nums"
                  title={formatAbsoluteTime(event.at)}
                >
                  {formatRelativeTime(event.at)}
                </span>
                <ActivityIcon kind={event.kind} />
                <div className="text-sm text-zinc-200">
                  <NavLink
                    href={runHref(event.identifier)}
                    className="font-mono text-[13px] text-emerald-300 hover:text-emerald-200 hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
                  >
                    {event.identifier}
                  </NavLink>{" "}
                  <span className="text-zinc-300">{event.summary}</span>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </>
  );
}
