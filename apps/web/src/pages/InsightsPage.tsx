import type { ReactNode } from "react";
import type { RetryingEntry, RunningEntry, SymphonyState } from "../api/types";
import { Gauge } from "../components/icons";
import { Card, CardContent, CardHeader } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/table";
import {
  formatDurationSeconds,
  formatNumber,
  formatRelativeTime,
  formatTokenCount,
  parseTimestamp,
  summarizeRateLimits,
} from "../lib/utils";

/**
 * Aggregates derived from the current snapshot only.
 *
 * Token and runtime figures come exclusively from the server's aggregate
 * `codex_totals` — the server sends no per-run token usage, so per-run
 * `tokens` are never read here. `inputTokens`, `outputTokens`,
 * `totalTokens`, and `secondsRunning` stay `null` when the snapshot does
 * not report them, so the UI can show "—" instead of a misleading zero.
 */
export interface InsightsSummary {
  runningCount: number;
  retryingCount: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  secondsRunning: number | null;
  meanTurns: number | null;
  maxTurns: number | null;
  longestRunning: { identifier: string; startedAt: string } | null;
  mostRetried: { identifier: string; attempt: number } | null;
  stalledCount: number;
  rateLimitSummary: string | null;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function countOrLength(value: number | undefined, fallback: number): number {
  const count = finiteOrNull(value);
  return count ?? fallback;
}

function identifierOf(entry: RunningEntry | RetryingEntry): string {
  return entry.issue_identifier?.trim() || entry.identifier?.trim() || "—";
}

/** Pure snapshot aggregates for the Insights page; `now` is explicit for tests. */
export function computeInsights(state: SymphonyState, now: Date): InsightsSummary {
  const runningCount = countOrLength(state.counts?.running, state.running.length);
  const retryingCount = countOrLength(state.counts?.retrying, state.retrying.length);

  const totals = state.codex_totals ?? null;
  const inputTokens = finiteOrNull(totals?.input_tokens);
  const outputTokens = finiteOrNull(totals?.output_tokens);
  const totalTokens = finiteOrNull(totals?.total_tokens);
  const secondsRunning = finiteOrNull(totals?.seconds_running);

  const turnCounts = state.running
    .map((entry) => finiteOrNull(entry.turn_count))
    .filter((value): value is number => value !== null);
  const meanTurns =
    turnCounts.length > 0
      ? turnCounts.reduce((sum, value) => sum + value, 0) / turnCounts.length
      : null;
  const maxTurns = turnCounts.length > 0 ? Math.max(...turnCounts) : null;

  let longestRunning: InsightsSummary["longestRunning"] = null;
  let longestStartedAt = Number.POSITIVE_INFINITY;
  for (const entry of state.running) {
    const startedAt = entry.started_at ?? null;
    const parsed = parseTimestamp(startedAt);
    if (!parsed || !startedAt) continue;
    const time = parsed.getTime();
    if (time < longestStartedAt) {
      longestStartedAt = time;
      longestRunning = { identifier: identifierOf(entry), startedAt };
    }
  }

  let mostRetried: InsightsSummary["mostRetried"] = null;
  for (const entry of state.retrying) {
    const attempt = finiteOrNull(entry.attempt);
    if (attempt === null) continue;
    if (!mostRetried || attempt > mostRetried.attempt) {
      mostRetried = { identifier: identifierOf(entry), attempt };
    }
  }

  let stalledCount = 0;
  for (const entry of state.running) {
    // `last_codex_event_at` is the pre-normalization spelling of the same field.
    const parsed = parseTimestamp(entry.last_event_at ?? entry.last_codex_event_at ?? entry.started_at);
    if (parsed && now.getTime() - parsed.getTime() > 60_000) {
      stalledCount += 1;
    }
  }

  return {
    runningCount,
    retryingCount,
    inputTokens,
    outputTokens,
    totalTokens,
    secondsRunning,
    meanTurns,
    maxTurns,
    longestRunning,
    mostRetried,
    stalledCount,
    rateLimitSummary: summarizeRateLimits(state.rate_limits),
  };
}

function MetricRow({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[180px_1fr] gap-x-4 gap-y-1 border-b border-line py-2.5 last:border-b-0">
      <dt className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
        {term}
      </dt>
      <dd className="min-w-0 text-sm text-zinc-200 tabular-nums">{children}</dd>
    </div>
  );
}

function formatMeanTurns(value: number | null): string {
  if (value === null) return "—";
  return Number.isInteger(value) ? formatNumber(value) : value.toFixed(1);
}

/** Insights (`/insights`): aggregates derived from the current snapshot only. */
export function InsightsPage({ state }: { state: SymphonyState }) {
  const now = new Date();
  const summary = computeInsights(state, now);

  const tokenRows = [
    {
      metric: "Total tokens",
      value: formatTokenCount(summary.totalTokens),
      title:
        summary.totalTokens !== null
          ? `${formatNumber(summary.totalTokens)} total tokens`
          : undefined,
      note: "aggregate across all sessions",
    },
    {
      metric: "Input tokens",
      value: formatTokenCount(summary.inputTokens),
      title:
        summary.inputTokens !== null
          ? `${formatNumber(summary.inputTokens)} input tokens`
          : undefined,
      note: "aggregate across all sessions",
    },
    {
      metric: "Output tokens",
      value: formatTokenCount(summary.outputTokens),
      title:
        summary.outputTokens !== null
          ? `${formatNumber(summary.outputTokens)} output tokens`
          : undefined,
      note: "aggregate across all sessions",
    },
    {
      metric: "Aggregate runtime",
      value: formatDurationSeconds(summary.secondsRunning),
      title:
        summary.secondsRunning !== null
          ? `${formatNumber(summary.secondsRunning)} aggregate seconds`
          : undefined,
      note: "aggregate session time",
    },
  ];

  const barEntries = state.running
    .map((entry) => ({ entry, turns: finiteOrNull(entry.turn_count) }))
    .filter((item): item is { entry: RunningEntry; turns: number } => item.turns !== null)
    .sort((a, b) => b.turns - a.turns || identifierOf(a.entry).localeCompare(identifierOf(b.entry)));

  return (
    <>
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Insights</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Aggregates from the current snapshot only — no historical trends or per-run
          usage are kept.
        </p>
      </div>

      <section aria-labelledby="insights-tokens-heading">
        <Card>
          <CardHeader
            titleAs="h2"
            title={<span id="insights-tokens-heading">Tokens &amp; runtime</span>}
            description="Server-reported totals across all sessions in this snapshot."
          />
          <CardContent className="px-0 pb-0">
            <Table>
              <TableCaption className="sr-only">
                Aggregate token and runtime totals
              </TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Metric</TableHead>
                  <TableHead scope="col" className="text-right">
                    Value
                  </TableHead>
                  <TableHead scope="col">Note</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tokenRows.map((row) => (
                  <TableRow key={row.metric}>
                    <TableCell className="whitespace-nowrap text-zinc-300">
                      {row.metric}
                    </TableCell>
                    <TableCell
                      className="font-mono text-right tabular-nums"
                      title={row.title}
                    >
                      {row.value}
                    </TableCell>
                    <TableCell className="text-xs text-zinc-400">{row.note}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="insights-runs-heading">
        <Card>
          <CardHeader
            titleAs="h2"
            title={<span id="insights-runs-heading">Current runs</span>}
            description="Derived from the runs in this snapshot."
          />
          <CardContent>
            <dl>
              <MetricRow term="Active runs">
                {formatNumber(summary.runningCount)}
              </MetricRow>
              <MetricRow term="Retrying runs">
                {formatNumber(summary.retryingCount)}
              </MetricRow>
              <MetricRow term="Mean turns">{formatMeanTurns(summary.meanTurns)}</MetricRow>
              <MetricRow term="Max turns">
                {summary.maxTurns !== null ? formatNumber(summary.maxTurns) : "—"}
              </MetricRow>
              <MetricRow term="Longest-running">
                {summary.longestRunning ? (
                  <>
                    <span className="font-mono">{summary.longestRunning.identifier}</span>{" "}
                    <time
                      dateTime={summary.longestRunning.startedAt}
                      className="whitespace-nowrap text-zinc-400"
                    >
                      {formatRelativeTime(summary.longestRunning.startedAt, now)}
                    </time>
                  </>
                ) : (
                  "—"
                )}
              </MetricRow>
              <MetricRow term="Most-retried">
                {summary.mostRetried ? (
                  <>
                    <span className="font-mono">{summary.mostRetried.identifier}</span>{" "}
                    <span className="whitespace-nowrap text-zinc-400">
                      attempt {formatNumber(summary.mostRetried.attempt)}
                    </span>
                  </>
                ) : (
                  "—"
                )}
              </MetricRow>
              <MetricRow term="Possibly stalled (>60s since last event or run start)">
                {formatNumber(summary.stalledCount)}
              </MetricRow>
            </dl>

            {barEntries.length > 0 ? (
              <div className="mt-4 border-t border-line pt-4">
                <h3 className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  Turns by run
                </h3>
                <ul className="mt-3 space-y-2">
                  {barEntries.map(({ entry, turns }) => {
                    const identifier = identifierOf(entry);
                    const percent =
                      summary.maxTurns && summary.maxTurns > 0
                        ? Math.round((turns / summary.maxTurns) * 100)
                        : 0;
                    const isMax = summary.maxTurns !== null && turns === summary.maxTurns;
                    return (
                      <li
                        key={`${identifier}-${entry.session_id ?? entry.issue_id ?? turns}`}
                        className="grid grid-cols-[140px_1fr_3rem] items-center gap-3"
                      >
                        <span
                          className="truncate font-mono text-xs text-zinc-200"
                          title={identifier}
                        >
                          {identifier}
                        </span>
                        <span aria-hidden="true" className="block h-1.5 min-w-0">
                          <span
                            className={`block h-1.5 ${isMax ? "bg-emerald-400" : "bg-zinc-600"}`}
                            style={{ width: `${percent}%` }}
                          />
                        </span>
                        <span className="text-right text-xs text-zinc-300 tabular-nums">
                          {formatNumber(turns)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="insights-rate-limits-heading">
        <Card>
          <CardHeader
            titleAs="h2"
            title={<span id="insights-rate-limits-heading">Rate limits</span>}
            description="Latest agent-reported snapshot."
          />
          <CardContent>
            {summary.rateLimitSummary ? (
              <dl>
                <MetricRow term="Latest snapshot">{summary.rateLimitSummary}</MetricRow>
              </dl>
            ) : (
              <EmptyState
                bare
                icon={<Gauge aria-hidden="true" className="size-5" />}
                title="No rate-limit snapshot yet"
                text="The agent hasn't reported rate limits in this snapshot."
              />
            )}
          </CardContent>
        </Card>
      </section>
    </>
  );
}
