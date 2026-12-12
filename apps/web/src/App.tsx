import { useState } from "react";
import { logout } from "./api/client";
import { operatorUser, type OperatorUser } from "./api/types";
import { AccessDeniedScreen, LoginScreen } from "./components/AuthScreens";
import {
  AlertTriangle,
  Flame,
  Loader2,
  LogOut,
  RefreshCw,
} from "./components/icons";
import { RetryingTable } from "./components/RetryingTable";
import { RunningTable } from "./components/RunningTable";
import { ConfigErrorBanner, StatCards } from "./components/StatCards";
import { Button } from "./components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./components/ui/card";
import { useSymphonyState } from "./hooks/useSymphonyState";
import { cn, formatAbsoluteTime, formatRelativeTime } from "./lib/utils";

function displayName(user: OperatorUser | null): string {
  if (!user) return "Operator";
  return user.name?.trim() || user.login?.trim() || user.email?.trim() || "Operator";
}

function initials(name: string): string {
  return name
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "O";
}

function UserArea({
  user,
  onLogout,
  loggingOut,
}: {
  user: OperatorUser | null;
  onLogout: () => void;
  loggingOut: boolean;
}) {
  const name = displayName(user);
  const subtitle = user?.login && user.login !== name ? user.login : user?.email;

  return (
    <div className="flex items-center gap-2 sm:gap-3">
      <div className="hidden items-center gap-2.5 sm:flex">
        {user?.avatar_url ? (
          <img
            src={user.avatar_url}
            alt=""
            width={32}
            height={32}
            referrerPolicy="no-referrer"
            className="size-8 rounded-full border border-line-strong object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="inline-flex size-8 items-center justify-center rounded-full border border-line-strong bg-zinc-800 font-mono text-xs font-semibold text-zinc-200"
          >
            {initials(name)}
          </span>
        )}
        <span className="hidden min-w-0 lg:block">
          <span className="block max-w-[160px] truncate text-sm leading-tight font-medium text-zinc-100">
            {name}
          </span>
          {subtitle ? (
            <span className="block max-w-[160px] truncate text-xs leading-tight text-zinc-500">
              {subtitle}
            </span>
          ) : null}
        </span>
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={onLogout}
        disabled={loggingOut}
        aria-label="Log out"
      >
        <LogOut aria-hidden="true" />
        <span className="hidden sm:inline">
          {loggingOut ? "Logging out…" : "Log out"}
        </span>
      </Button>
    </div>
  );
}

function LoadingScreen() {
  return (
    <main
      role="status"
      aria-live="polite"
      className="flex min-h-screen flex-col items-center justify-center gap-3 bg-zinc-950 px-4"
    >
      <Loader2 aria-hidden="true" className="size-6 animate-spin text-emerald-400" />
      <p className="text-sm text-zinc-400">Loading Symphony state…</p>
    </main>
  );
}

function LoadErrorScreen({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 py-10">
      <Card className="w-full max-w-md border-red-500/30 text-center" role="alert">
        <CardHeader className="items-center gap-3 px-8 pt-8">
          <span
            aria-hidden="true"
            className="inline-flex size-12 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10"
          >
            <AlertTriangle className="size-6 text-red-300" />
          </span>
          <CardTitle className="text-xl">Couldn&apos;t load Symphony state</CardTitle>
          <CardDescription className="break-words">{message}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 px-8 pb-8">
          <Button onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            Retry now
          </Button>
          <p className="text-xs text-zinc-500">
            The dashboard keeps polling every 3 seconds and will recover when
            the daemon is reachable again.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}

export default function App() {
  const {
    data,
    authStatus,
    isLoading,
    isRefreshing,
    error,
    fetchedAt,
    reload,
    refreshNow,
  } = useSymphonyState();
  const [loggingOut, setLoggingOut] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  if (authStatus === "unauthenticated") return <LoginScreen />;
  if (authStatus === "forbidden") return <AccessDeniedScreen />;
  if (isLoading && !data) return <LoadingScreen />;
  if (!data) {
    return <LoadErrorScreen message={error ?? "Unknown error"} onRetry={() => void reload()} />;
  }

  const user = operatorUser(data);
  const isStale = error !== null;
  const bannerError = actionError ?? error;

  const handleLogout = async () => {
    setLoggingOut(true);
    setActionError(null);
    try {
      await logout();
      window.location.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Log out failed");
      setLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950">
      <a href="#runs" className="skip-link">
        Skip to runs
      </a>

      <header className="sticky top-0 z-40 border-b border-line bg-zinc-950/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-3 px-4 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden="true"
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-panel-raised"
            >
              <Flame className="size-5 text-amber-400" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-[15px] leading-tight font-semibold tracking-tight text-zinc-50">
                Ember Symphony
              </h1>
              <p className="hidden text-xs leading-tight text-zinc-500 sm:block">
                Operator console
              </p>
            </div>
          </div>

          <p
            className="ml-2 hidden items-center gap-2 text-xs font-medium md:flex"
            role="status"
            aria-label={
              isStale
                ? "Connection stale — showing last known state"
                : "Live — polling every 3 seconds"
            }
          >
            <span className="relative flex size-2" aria-hidden="true">
              {isStale ? (
                <span className="relative inline-flex size-2 rounded-full bg-amber-400" />
              ) : (
                <>
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
                </>
              )}
            </span>
            <span className={isStale ? "text-amber-300" : "text-emerald-300"}>
              {isStale ? "Stale" : "Live"}
            </span>
            {fetchedAt ? (
              <span className="font-normal text-zinc-500 tabular-nums">
                updated {formatRelativeTime(fetchedAt.toISOString())}
              </span>
            ) : null}
          </p>

          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void refreshNow()}
              disabled={isRefreshing}
              aria-label="Refresh Symphony state now"
            >
              <RefreshCw
                aria-hidden="true"
                className={cn(isRefreshing && "animate-spin")}
              />
              <span className="hidden sm:inline">
                {isRefreshing ? "Refreshing…" : "Refresh"}
              </span>
            </Button>
            <span aria-hidden="true" className="h-6 w-px bg-line" />
            <UserArea user={user} onLogout={() => void handleLogout()} loggingOut={loggingOut} />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-4 px-4 py-5 sm:px-6 sm:py-6">
        {bannerError ? (
          <div
            role={actionError ? "alert" : "status"}
            className="flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-red-200"
          >
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4.5 shrink-0 text-red-300" />
            <p className="text-sm break-words">
              {actionError
                ? `Action failed: ${actionError}`
                : `Couldn't refresh state — showing last known state. (${bannerError})`}
            </p>
          </div>
        ) : null}

        <ConfigErrorBanner state={data} />

        <h2 className="sr-only">Runtime summary</h2>
        <StatCards state={data} />

        <div id="runs" className="space-y-4">
          <RunningTable running={data.running} />
          <RetryingTable retrying={data.retrying} />
        </div>

        <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 pb-4 font-mono text-[11px] text-zinc-600">
          <span>GET /api/v1/state</span>
          <span aria-hidden="true">·</span>
          <span>polls every 3s</span>
          {data.generated_at ? (
            <>
              <span aria-hidden="true">·</span>
              <span title={formatAbsoluteTime(data.generated_at)}>
                generated {formatRelativeTime(data.generated_at)}
              </span>
            </>
          ) : null}
          {fetchedAt ? (
            <>
              <span aria-hidden="true">·</span>
              <span>fetched {formatAbsoluteTime(fetchedAt.toISOString())}</span>
            </>
          ) : null}
        </footer>
      </main>
    </div>
  );
}
