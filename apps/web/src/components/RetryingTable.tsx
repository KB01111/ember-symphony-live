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
import { Card, CardContent, CardHeader } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

function EmptyRetrying() {
  return (
    <div className="px-6 py-10">
      <EmptyState
        bare
        icon={<RotateCcw aria-hidden="true" className="size-5" />}
        title="Nothing retrying"
        text="No runs are waiting in backoff. Failed attempts will reappear here with their next due time."
      />
    </div>
  );
}

export function RetryingTable({
  retrying,
  detailHref,
}: {
  retrying: RetryingEntry[];
  /** When provided, identifiers link to the internal run detail page. */
  detailHref?: (identifier: string) => string;
}) {
  return (
    <section aria-labelledby="retrying-heading">
      <Card>
        <CardHeader
          className="pb-3"
          titleAs="h2"
          title={<span id="retrying-heading">Retrying</span>}
          description="Runs scheduled for another attempt after backoff."
          action={
            <Badge
              tone={retrying.length > 0 ? "warning" : "neutral"}
              dot={retrying.length > 0}
            >
              {retrying.length} queued
            </Badge>
          }
        />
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
                        <IssueIdentifier
                          entry={entry}
                          detailHref={
                            detailHref && entry.issue_identifier
                              ? detailHref(entry.issue_identifier)
                              : undefined
                          }
                        />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {entry.attempt != null ? (
                          <Badge tone="warning">Attempt {entry.attempt}</Badge>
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
