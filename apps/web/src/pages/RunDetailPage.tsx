import type { ReactNode } from "react";
import {
  issueUrl,
  retryDueInSeconds,
  workspacePath,
  type RetryingEntry,
  type RunningEntry,
  type SymphonyState,
} from "../api/types";
import { NavLink } from "../components/NavLink";
import { stateBadgeTone } from "../components/RunningTable";
import { ArrowLeft, ExternalLink, Search } from "../components/icons";
import { Badge } from "../components/ui/badge";
import { Card, CardContent, CardHeader } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import {
  formatAbsoluteTime,
  formatDueInSeconds,
  formatRelativeTime,
} from "../lib/utils";

/**
 * Find the live entry for an identifier. Exact, case-sensitive match on
 * `issue_identifier`; a running entry wins if the identifier somehow
 * appears in both lists.
 */
export function findEntry(
  state: SymphonyState,
  identifier: string,
):
  | { kind: "running"; entry: RunningEntry }
  | { kind: "retrying"; entry: RetryingEntry }
  | null {
  const running = state.running.find(
    (entry) => entry.issue_identifier === identifier,
  );
  if (running) return { kind: "running", entry: running };

  const retrying = state.retrying.find(
    (entry) => entry.issue_identifier === identifier,
  );
  if (retrying) return { kind: "retrying", entry: retrying };

  return null;
}

const backLinkClass =
  "inline-flex min-h-8 items-center gap-1.5 rounded-sm text-sm font-medium text-emerald-300 hover:text-emerald-200 hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950";

const termClass =
  "text-[11px] font-medium uppercase tracking-wider text-zinc-400";
const descriptionClass = "min-w-0 text-sm text-zinc-200";
const monoDescriptionClass =
  "min-w-0 break-all font-mono text-[13px] text-zinc-200";

function Dash() {
  return <span className="text-zinc-500">—</span>;
}

/** One definition-list row in the Summary card: label, then value. */
function DetailRow({
  term,
  className = descriptionClass,
  children,
}: {
  term: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-1 border-b border-line py-2.5 last:border-0 sm:grid-cols-[140px_minmax(0,1fr)]">
      <dt className={termClass}>{term}</dt>
      <dd className={className}>{children}</dd>
    </div>
  );
}

/** One definition-list row in the right rail: label above its value. */
function RailRow({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="border-b border-line py-2.5 first:pt-0 last:border-0">
      <dt className={termClass}>{term}</dt>
      <dd className="mt-1 min-w-0">{children}</dd>
    </div>
  );
}

/** Relative + absolute timestamp, e.g. "4m ago · 24 Feb 2026, 20:14:59". */
function Timestamp({ value }: { value: string }) {
  return (
    <time
      dateTime={value}
      title={formatAbsoluteTime(value)}
      className="tabular-nums"
    >
      {formatRelativeTime(value)} · {formatAbsoluteTime(value)}
    </time>
  );
}

/** Run detail (`/runs/:identifier`), derived from the shared polled state. */
export function RunDetailPage({
  state,
  identifier,
}: {
  state: SymphonyState;
  identifier: string;
}) {
  const found = findEntry(state, identifier);
  const runningEntry =
    found && found.kind === "running" ? found.entry : null;
  const retryingEntry =
    found && found.kind === "retrying" ? found.entry : null;

  const title = runningEntry?.title?.trim()
    ? runningEntry.title.trim()
    : null;
  const runningState = runningEntry?.state?.trim()
    ? runningEntry.state.trim()
    : null;
  const workspace = runningEntry ? workspacePath(runningEntry) : null;
  const lastEventAt =
    runningEntry?.last_event_at ?? runningEntry?.last_codex_event_at ?? null;
  const trackerUrl = found ? issueUrl(found.entry) : null;
  const dueInSeconds = retryingEntry
    ? retryDueInSeconds(retryingEntry)
    : null;

  return (
    <>
      <p>
        <NavLink href="/runs" className={backLinkClass}>
          <ArrowLeft aria-hidden="true" className="size-4" />
          All runs
        </NavLink>
      </p>

      <div>
        <h1 className="font-mono text-xl font-semibold tracking-tight text-zinc-50">
          {identifier}
        </h1>
        {title ? (
          <p className="mt-1 text-sm text-zinc-300">{title}</p>
        ) : null}
        {found ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {runningState ? (
              <Badge tone={stateBadgeTone(runningState)}>
                {runningState}
              </Badge>
            ) : null}
            {runningEntry ? (
              <Badge tone="success" live>
                Running
              </Badge>
            ) : (
              <Badge tone={stateBadgeTone("Retrying")}>Retrying</Badge>
            )}
          </div>
        ) : null}
        {runningEntry?.started_at ? (
          <p
            className="mt-1.5 text-xs tabular-nums text-zinc-400"
            title={formatAbsoluteTime(runningEntry.started_at)}
          >
            <time dateTime={runningEntry.started_at}>
              Started {formatRelativeTime(runningEntry.started_at)} ·{" "}
              {formatAbsoluteTime(runningEntry.started_at)}
            </time>
          </p>
        ) : null}
      </div>

      {!found ? (
        <Card>
          <CardContent>
            <EmptyState
              bare
              icon={<Search aria-hidden="true" className="size-5" />}
              title="Not currently running or retrying"
              text={
                <>
                  <span className="font-mono text-[13px]">{identifier}</span>{" "}
                  may have just finished — Symphony keeps no history of
                  completed runs.
                </>
              }
              action={
                <NavLink href="/runs" className={backLinkClass}>
                  Back to runs
                </NavLink>
              }
            />
          </CardContent>
        </Card>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <section aria-labelledby="run-summary-heading">
            <Card>
              <CardHeader
                titleAs="h2"
                title={<span id="run-summary-heading">Summary</span>}
              />
              <CardContent>
                <dl>
                  {runningEntry ? (
                    <>
                      <DetailRow term="State">
                        {runningState ?? <Dash />}
                      </DetailRow>
                      {title ? (
                        <DetailRow term="Title">{title}</DetailRow>
                      ) : null}
                      <DetailRow
                        term="Session"
                        className={monoDescriptionClass}
                      >
                        {runningEntry.session_id?.trim() ? (
                          runningEntry.session_id
                        ) : (
                          <Dash />
                        )}
                      </DetailRow>
                      <DetailRow
                        term="Thread"
                        className={monoDescriptionClass}
                      >
                        {runningEntry.thread_id?.trim() ? (
                          runningEntry.thread_id
                        ) : (
                          <Dash />
                        )}
                      </DetailRow>
                      <DetailRow
                        term="Turn ID"
                        className={monoDescriptionClass}
                      >
                        {runningEntry.turn_id?.trim() ? (
                          runningEntry.turn_id
                        ) : (
                          <Dash />
                        )}
                      </DetailRow>
                      <DetailRow
                        term="Turns"
                        className={`${descriptionClass} tabular-nums`}
                      >
                        {runningEntry.turn_count != null ? (
                          runningEntry.turn_count
                        ) : (
                          <Dash />
                        )}
                      </DetailRow>
                      <DetailRow
                        term="Started"
                        className={`${descriptionClass} tabular-nums`}
                      >
                        {runningEntry.started_at ? (
                          <Timestamp value={runningEntry.started_at} />
                        ) : (
                          <Dash />
                        )}
                      </DetailRow>
                      <DetailRow
                        term="Last event"
                        className={`${descriptionClass} tabular-nums`}
                      >
                        {lastEventAt ? (
                          <Timestamp value={lastEventAt} />
                        ) : (
                          <Dash />
                        )}
                      </DetailRow>
                      <DetailRow
                        term="Workspace"
                        className={monoDescriptionClass}
                      >
                        {workspace ?? <Dash />}
                      </DetailRow>
                    </>
                  ) : retryingEntry ? (
                    <>
                      <DetailRow
                        term="Attempt"
                        className={`${descriptionClass} tabular-nums`}
                      >
                        {retryingEntry.attempt != null ? (
                          retryingEntry.attempt
                        ) : (
                          <Dash />
                        )}
                      </DetailRow>
                      <DetailRow
                        term="Due in"
                        className={`${descriptionClass} tabular-nums`}
                      >
                        {dueInSeconds != null ? (
                          formatDueInSeconds(dueInSeconds)
                        ) : (
                          <Dash />
                        )}
                      </DetailRow>
                      <DetailRow
                        term="Due at"
                        className={`${descriptionClass} tabular-nums`}
                      >
                        {retryingEntry.due_at ? (
                          <time
                            dateTime={retryingEntry.due_at}
                            title={formatAbsoluteTime(retryingEntry.due_at)}
                            className="tabular-nums"
                          >
                            {formatAbsoluteTime(retryingEntry.due_at)}
                          </time>
                        ) : (
                          <Dash />
                        )}
                      </DetailRow>
                      <DetailRow term="Error">
                        {retryingEntry.error?.trim() ? (
                          <span className="break-words text-red-300">
                            {retryingEntry.error}
                          </span>
                        ) : (
                          <Dash />
                        )}
                      </DetailRow>
                    </>
                  ) : null}
                </dl>
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="run-identifiers-heading">
            <Card>
              <CardHeader
                titleAs="h2"
                title={
                  <span id="run-identifiers-heading">Identifiers &amp; links</span>
                }
              />
              <CardContent>
                <dl>
                  <RailRow term="Tracker">
                    {trackerUrl ? (
                      <a
                        href={trackerUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${identifier} in the tracker (opens in a new tab)`}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-sm text-sm font-medium text-emerald-300 hover:text-emerald-200 hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
                      >
                        Open in tracker
                        <ExternalLink aria-hidden="true" className="size-3.5" />
                      </a>
                    ) : (
                      <Dash />
                    )}
                  </RailRow>
                  {runningEntry ? (
                    <>
                      <RailRow term="Workspace">
                        {workspace ? (
                          <span
                            className="block truncate font-mono text-[13px] text-zinc-200"
                            title={workspace}
                          >
                            {workspace}
                          </span>
                        ) : (
                          <Dash />
                        )}
                      </RailRow>
                      <RailRow term="Session">
                        {runningEntry.session_id?.trim() ? (
                          <span
                            className="block truncate font-mono text-[13px] text-zinc-200"
                            title={runningEntry.session_id}
                          >
                            {runningEntry.session_id}
                          </span>
                        ) : (
                          <Dash />
                        )}
                      </RailRow>
                    </>
                  ) : null}
                </dl>
                <p className="mt-3 text-xs text-zinc-400">
                  Detail reflects the live snapshot — the daemon keeps no run
                  history.
                </p>
              </CardContent>
            </Card>
          </section>
        </div>
      )}
    </>
  );
}
