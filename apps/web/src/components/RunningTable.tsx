import { workspacePath as getWorkspacePath, type RunningEntry } from "../api/types";
import { formatAbsoluteTime, formatRelativeTime } from "../lib/utils";
import { Play } from "./icons";
import { IssueIdentifier } from "./IssueIdentifier";
import { Badge, stateBadgeVariant } from "./ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

function EmptyRunning() {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <span
        aria-hidden="true"
        className="inline-flex size-11 items-center justify-center rounded-full border border-line bg-zinc-900 text-zinc-400"
      >
        <Play className="size-5" />
      </span>
      <p className="text-sm font-medium text-zinc-200">No active runs</p>
      <p className="max-w-md text-sm text-zinc-500">
        No active runs. Label a GitHub issue{" "}
        <code className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-xs text-zinc-300">
          symphony
        </code>{" "}
        to dispatch work.
      </p>
    </div>
  );
}

export function RunningTable({ running }: { running: RunningEntry[] }) {
  return (
    <section aria-labelledby="running-heading">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle id="running-heading">Running sessions</CardTitle>
            <Badge variant={running.length > 0 ? "success" : "secondary"}>
              {running.length} active
            </Badge>
          </div>
          <CardDescription>
            Live coding-agent sessions, newest activity first.
          </CardDescription>
        </CardHeader>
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
                    <TableRow key={entry.issue_id || entry.issue_identifier}>
                      <TableCell className="whitespace-nowrap">
                        <IssueIdentifier entry={entry} />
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
                          <Badge variant={stateBadgeVariant(state)}>{state}</Badge>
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
