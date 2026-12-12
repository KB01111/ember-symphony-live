import { workspacePath as getWorkspacePath, type RunningEntry } from "../api/types";
import { formatAbsoluteTime, formatRelativeTime } from "../lib/utils";
import { Play } from "./icons";
import { IssueIdentifier } from "./IssueIdentifier";
import { Badge, type BadgeTone } from "./ui/badge";
import { Card, CardContent, CardHeader } from "./ui/card";
import { EmptyState } from "./ui/empty-state";

/**
 * Map a tracker/orchestrator state name to an AffectUI badge tone.
 * Case-insensitive substring matching so provider state names ("In
 * Progress", "Human Review", "Blocked", …) get sensible colours.
 */
export function stateBadgeTone(state: string | null | undefined): BadgeTone {
  if (!state) return "neutral";
  const s = state.trim().toLowerCase();
  if (
    s.includes("progress") ||
    s.includes("running") ||
    s.includes("active") ||
    s.includes("review") ||
    s.includes("doing")
  ) {
    return "success";
  }
  if (
    s.includes("block") ||
    s.includes("fail") ||
    s.includes("error") ||
    s.includes("stall")
  ) {
    return "danger";
  }
  if (
    s.includes("retry") ||
    s.includes("queue") ||
    s.includes("wait") ||
    s.includes("pending")
  ) {
    return "warning";
  }
  if (s.includes("done") || s.includes("closed") || s.includes("complete")) {
    return "info";
  }
  return "neutral";
}
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

function EmptyRunning() {
  return (
    <div className="px-6 py-12">
      <EmptyState
        bare
        icon={<Play aria-hidden="true" className="size-5" />}
        title="No active runs"
        text={
          <>
            Label a GitHub issue{" "}
            <code className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-xs text-zinc-300">
              symphony
            </code>{" "}
            to dispatch work.
          </>
        }
      />
    </div>
  );
}

export function RunningTable({
  running,
  detailHref,
}: {
  running: RunningEntry[];
  /** When provided, identifiers link to the internal run detail page. */
  detailHref?: (identifier: string) => string;
}) {
  return (
    <section aria-labelledby="running-heading">
      <Card>
        <CardHeader
          className="pb-3"
          titleAs="h2"
          title={<span id="running-heading">Running sessions</span>}
          description="Live coding-agent sessions, newest activity first."
          action={
            <Badge
              tone={running.length > 0 ? "success" : "neutral"}
              live={running.length > 0}
            >
              {running.length} active
            </Badge>
          }
        />
        <CardContent className="px-0 pb-0">
          {running.length === 0 ? (
            <EmptyRunning />
          ) : (
            <Table>
              <caption className="sr-only">
                Active Symphony agent sessions
              </caption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Identifier</TableHead>
                  <TableHead scope="col">Title</TableHead>
                  <TableHead scope="col">State</TableHead>
                  <TableHead scope="col">Session</TableHead>
                  <TableHead scope="col" className="text-right">
                    Turns
                  </TableHead>
                  <TableHead scope="col">Started</TableHead>
                  <TableHead scope="col">Last event</TableHead>
                  <TableHead scope="col">Workspace</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {running.map((entry) => {
                  const workspace = getWorkspacePath(entry);
                  const state = entry.state?.trim();
                  return (
                    <TableRow key={entry.issue_id || entry.issue_identifier || entry.session_id}>
                      <TableCell className="whitespace-nowrap">
                        <IssueIdentifier
                          entry={entry}
                          detailHref={
                            detailHref && entry.issue_identifier
                              ? detailHref(entry.issue_identifier)
                              : undefined
                          }
                        />
                      </TableCell>
                      <TableCell className="max-w-[280px]">
                        <span
                          className="block truncate text-zinc-300"
                          title={entry.title ?? undefined}
                        >
                          {entry.title?.trim() || "—"}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {state ? (
                          <Badge tone={stateBadgeTone(state)}>{state}</Badge>
                        ) : (
                          <span className="text-zinc-500">—</span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[180px]">
                        <span
                          className="block truncate font-mono text-xs text-zinc-400"
                          title={entry.session_id ?? undefined}
                        >
                          {entry.session_id || "—"}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {entry.turn_count ?? "—"}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {entry.started_at ? (
                          <time
                            dateTime={entry.started_at}
                            title={formatAbsoluteTime(entry.started_at)}
                          >
                            {formatRelativeTime(entry.started_at)}
                          </time>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {entry.last_event_at ? (
                          <time
                            dateTime={entry.last_event_at}
                            title={
                              entry.last_message
                                ? `${entry.last_message} · ${formatAbsoluteTime(entry.last_event_at)}`
                                : formatAbsoluteTime(entry.last_event_at)
                            }
                            className="tabular-nums"
                          >
                            {formatRelativeTime(entry.last_event_at)}
                          </time>
                        ) : (
                          <span className="text-zinc-500">—</span>
                        )}
                        {entry.last_event ? (
                          <span className="block font-mono text-[11px] text-zinc-500">
                            {entry.last_event}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="max-w-[220px]">
                        {workspace ? (
                          <span
                            className="block truncate font-mono text-xs text-zinc-400"
                            title={workspace}
                          >
                            {workspace}
                          </span>
                        ) : (
                          <span className="text-zinc-500">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
