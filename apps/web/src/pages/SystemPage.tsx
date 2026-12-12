import type { ReactNode } from "react";
import { operatorUser, type SymphonyState } from "../api/types";
import { Gauge } from "../components/icons";
import { Card, CardContent, CardHeader } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import {
  cn,
  configErrorMessage,
  formatAbsoluteTime,
  formatDurationSeconds,
  formatNumber,
  formatRelativeTime,
  summarizeRateLimits,
} from "../lib/utils";

function Row({
  term,
  mono,
  children,
}: {
  term: string;
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-x-4 gap-y-1 border-b border-line py-2.5 last:border-b-0 sm:grid-cols-[160px_minmax(0,1fr)]">
      <dt className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
        {term}
      </dt>
      <dd
        className={cn(
          "min-w-0 text-sm text-zinc-200",
          mono && "font-mono tabular-nums",
        )}
      >
        {children}
      </dd>
    </div>
  );
}

/** System (`/system`): read-only daemon diagnostics. */
export function SystemPage({
  state,
  fetchedAt,
}: {
  state: SymphonyState;
  fetchedAt: Date | null;
}) {
  const configError = configErrorMessage(state.config_error) ?? "None";
  const runningCount = state.counts?.running ?? state.running.length;
  const retryingCount = state.counts?.retrying ?? state.retrying.length;
  const totals = state.codex_totals;
  const secondsRunning = totals?.seconds_running;
  const rateLimitSummary = summarizeRateLimits(state.rate_limits);
  const hasRateLimits = state.rate_limits != null;
  const user = operatorUser(state);
  const fetchedAtIso = fetchedAt?.toISOString() ?? null;

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">System</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Read-only daemon diagnostics. Settings are edited in WORKFLOW.md on the
          server.
        </p>
      </div>

      <section aria-labelledby="system-daemon-heading">
        <Card>
          <CardHeader
            titleAs="h2"
            title={<span id="system-daemon-heading">Daemon</span>}
          />
          <CardContent>
            <dl>
              <Row term="Endpoint" mono>
                GET /api/v1/state
              </Row>
              <Row term="Poll interval">3s (dashboard)</Row>
              <Row term="Generated at" mono>
                {state.generated_at ? (
                  <time dateTime={state.generated_at}>
                    {formatAbsoluteTime(state.generated_at)} ·{" "}
                    {formatRelativeTime(state.generated_at)}
                  </time>
                ) : (
                  "—"
                )}
              </Row>
              <Row term="Last tick at" mono>
                {state.last_tick_at ? (
                  <time dateTime={state.last_tick_at}>
                    {formatAbsoluteTime(state.last_tick_at)}
                  </time>
                ) : (
                  "—"
                )}
              </Row>
              <Row term="Fetched at" mono>
                {fetchedAtIso ? (
                  <time dateTime={fetchedAtIso}>
                    {formatAbsoluteTime(fetchedAtIso)}
                  </time>
                ) : (
                  "—"
                )}
              </Row>
              <Row term="Configuration error">{configError}</Row>
            </dl>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="system-counts-heading">
        <Card>
          <CardHeader
            titleAs="h2"
            title={<span id="system-counts-heading">Counts &amp; totals</span>}
          />
          <CardContent>
            <dl>
              <Row term="Running" mono>
                {formatNumber(runningCount)}
              </Row>
              <Row term="Retrying" mono>
                {formatNumber(retryingCount)}
              </Row>
              <Row term="Input tokens" mono>
                {formatNumber(totals?.input_tokens)}
              </Row>
              <Row term="Output tokens" mono>
                {formatNumber(totals?.output_tokens)}
              </Row>
              <Row term="Total tokens" mono>
                {formatNumber(totals?.total_tokens)}
              </Row>
              <Row term="Aggregate runtime" mono>
                {secondsRunning != null
                  ? `${formatDurationSeconds(secondsRunning)} (${formatNumber(secondsRunning)} seconds)`
                  : formatDurationSeconds(secondsRunning)}
              </Row>
            </dl>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="system-rate-limits-heading">
        <Card>
          <CardHeader
            titleAs="h2"
            title={<span id="system-rate-limits-heading">Rate limits</span>}
          />
          <CardContent>
            {rateLimitSummary ? (
              <dl>
                <Row term="Latest snapshot">{rateLimitSummary}</Row>
              </dl>
            ) : hasRateLimits ? null : (
              <EmptyState
                bare
                icon={<Gauge aria-hidden="true" className="size-5" />}
                title="No rate-limit snapshot yet"
                text="The agent hasn't reported rate limits in this snapshot."
              />
            )}
            {hasRateLimits ? (
              <details className="mt-4">
                <summary className="cursor-pointer text-sm text-zinc-200 focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950">
                  Raw payload
                </summary>
                <pre className="mt-2 overflow-x-auto rounded-lg border border-line bg-panel-raised p-3 font-mono text-xs text-zinc-300">
                  {JSON.stringify(state.rate_limits, null, 2)}
                </pre>
              </details>
            ) : null}
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="system-operator-heading">
        <Card>
          <CardHeader
            titleAs="h2"
            title={<span id="system-operator-heading">Operator</span>}
          />
          <CardContent>
            {user ? (
              <dl>
                <Row term="Name">{user.name?.trim() || "—"}</Row>
                <Row term="Login">{user.login?.trim() || "—"}</Row>
                <Row term="Email">{user.email?.trim() || "—"}</Row>
              </dl>
            ) : (
              <p className="text-sm text-zinc-400">
                Sign-in identity is not exposed by the API.
              </p>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
