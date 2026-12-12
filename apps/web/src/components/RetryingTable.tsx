import {
  retryDueInSeconds,
  type RetryingEntry,
} from "../api/types";
import {
  formatAbsoluteTime,
  formatDueInSeconds,
} from "../lib/utils";
import { RotateCcw } from "./icons";
import { IssueIdentifier } from "./IssueIdentifier";
import { Badge } from "./ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

function EmptyRetrying() {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <span
        aria-hidden="true"
        className="inline-flex size-11 items-center justify-center rounded-full border border-line bg-zinc-900 text-zinc-400"
      >
        <RotateCcw className="size-5" />
      </span>
      <p className="text-sm font-medium text-zinc-200">Nothing retrying</p>
      <p className="max-w-md text-sm text-zinc-500">
        No runs are waiting in backoff. Failed attempts will reappear here
        with their next due time.
      </p>
    </div>
  );
}

export function RetryingTable({ retrying }: { retrying: RetryingEntry[] }) {
  return (
    <section aria-labelledby="retrying-heading">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle id="retrying-heading">Retrying</CardTitle>
            <Badge variant={retrying.length > 0 ? "warning" : "secondary"}>
              {retrying.length} queued
            </Badge>
          </div>
          <CardDescription>
            Runs scheduled for another attempt after backoff.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {retrying.length === 0 ? (
            <EmptyRetrying />
          ) : (
            <Table>
              <caption className="sr-only">
                Symphony runs waiting to retry
              </caption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Identifier</TableHead>
                  <TableHead scope="col">Attempt</TableHead>
                  <TableHead scope="col">Due in</TableHead>
                  <TableHead scope="col">Error</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {retrying.map((entry) => {
                  const dueIn = retryDueInSeconds(entry);
                  return (
                    <TableRow
                      key={entry.issue_id || entry.issue_identifier}
                    >
                      <TableCell className="whitespace-nowrap">
                        <IssueIdentifier entry={entry} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {entry.attempt != null ? (
                          <Badge variant="warning">Attempt {entry.attempt}</Badge>
                        ) : (
                          <span className="text-zinc-500">—</span>
                        )}
                      </TableCell>
                      <TableCell className="font-mono whitespace-nowrap tabular-nums">
                        {entry.due_at ? (
                          <time
                            dateTime={entry.due_at}
                            title={`Due at ${formatAbsoluteTime(entry.due_at)}`}
                          >
                            {formatDueInSeconds(dueIn)}
                          </time>
                        ) : (
                          formatDueInSeconds(dueIn)
                        )}
                      </TableCell>
                      <TableCell className="max-w-[420px]">
                        {entry.error ? (
                          <span
                            className="block truncate text-red-300"
                            title={entry.error}
                          >
                            {entry.error}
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
