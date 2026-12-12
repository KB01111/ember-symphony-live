import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import type { SymphonyState } from "../api/types";
import {
  cn,
  configErrorMessage,
  formatDurationSeconds,
  formatNumber,
  formatTokenCount,
  summarizeRateLimits,
} from "../lib/utils";
import { Activity, AlertTriangle, Gauge, RotateCcw, Timer, Zap } from "./icons";
import { Badge } from "./ui/badge";
import { Card, CardContent } from "./ui/card";

interface StatCardProps {
  label: string;
  value: string;
  hint?: string;
  icon: LucideIcon;
  iconClassName: string;
  /** Small status pill beside the label, e.g. a live dot for the running count. */
  badge?: ReactNode;
  /** Accessible description of the value (defaults to the visible value). */
  ariaLabel?: string;
}

function StatCard({ label, value, hint, icon: Icon, iconClassName, badge, ariaLabel }: StatCardProps) {
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-3 p-4 pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
              {label}
            </p>
            {badge}
          </div>
          <p
            className="mt-1.5 truncate font-mono text-2xl font-semibold tracking-tight text-zinc-50 tabular-nums"
            aria-label={ariaLabel}
            title={ariaLabel}
          >
            {value}
          </p>
          {hint ? (
            <p className="mt-1 truncate text-xs text-zinc-500" title={hint}>
              {hint}
            </p>
          ) : null}
        </div>
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-line bg-zinc-900",
            iconClassName,
          )}
        >
          <Icon className="size-4.5" />
        </span>
      </CardContent>
    </Card>
  );
}

export function ConfigErrorBanner({ state }: { state: SymphonyState }) {
  const message = configErrorMessage(state.config_error);
  if (!message) return null;

  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3.5 text-amber-200"
    >
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-amber-400" />
      <div className="min-w-0">
        <p className="text-sm font-semibold">Configuration error</p>
        <p className="mt-0.5 text-sm break-words text-amber-200/90">{message}</p>
        <p className="mt-1 text-xs text-amber-200/70">
          The daemon is still reporting state, but new dispatches may be
          paused. Check <code className="font-mono">WORKFLOW.md</code> and the
          server logs, then refresh.
        </p>
      </div>
    </div>
  );
}

export function StatCards({ state }: { state: SymphonyState }) {
  const runningCount = state.counts?.running ?? state.running.length;
  const retryingCount = state.counts?.retrying ?? state.retrying.length;
  const totals = state.codex_totals;
  const rateLimits = summarizeRateLimits(state.rate_limits);

  const tokenHint =
    totals && (totals.input_tokens || totals.output_tokens)
      ? `in ${formatNumber(totals.input_tokens)} · out ${formatNumber(totals.output_tokens)}`
      : "aggregate across all sessions";

  return (
    <ul
      aria-label="Symphony runtime summary"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
    >
      <li>
        <StatCard
          label="Running"
          value={String(runningCount)}
          hint="active agent sessions"
          icon={Activity}
          iconClassName="text-emerald-300"
          badge={
            runningCount > 0 ? (
              <Badge tone="success" live>
                Live
              </Badge>
            ) : (
              <Badge tone="neutral" dot>
                Idle
              </Badge>
            )
          }
        />
      </li>
      <li>
        <StatCard
          label="Retrying"
          value={String(retryingCount)}
          hint="queued for another attempt"
          icon={RotateCcw}
          iconClassName="text-amber-300"
          badge={
            retryingCount > 0 ? (
              <Badge tone="warning" dot>
                Queued
              </Badge>
            ) : (
              <Badge tone="neutral" dot>
                Clear
              </Badge>
            )
          }
        />
      </li>
      <li>
        <StatCard
          label="Total tokens"
          value={formatTokenCount(totals?.total_tokens)}
          hint={tokenHint}
          ariaLabel={`${formatNumber(totals?.total_tokens)} total tokens`}
          icon={Zap}
          iconClassName="text-zinc-300"
        />
      </li>
      <li>
        <StatCard
          label="Runtime"
          value={formatDurationSeconds(totals?.seconds_running)}
          hint={
            totals?.seconds_running != null
              ? `${formatNumber(totals.seconds_running)} aggregate seconds`
              : "aggregate session time"
          }
          icon={Timer}
          iconClassName="text-zinc-300"
        />
      </li>
      <li>
        <StatCard
          label="Rate limits"
          value={rateLimits ?? "None reported"}
          hint={rateLimits ? "latest agent snapshot" : "no snapshot yet"}
          icon={Gauge}
          iconClassName="text-zinc-300"
          ariaLabel={rateLimits ? `Rate limits: ${rateLimits}` : "No rate limit data reported"}
        />
      </li>
    </ul>
  );
}
