import { useEffect, useRef } from "react";
import { AccessDeniedScreen, LoginScreen } from "./components/AuthScreens";
import { AppShell } from "./components/AppShell";
import { AlertTriangle, Flame, RefreshCw } from "./components/icons";
import { Card, CardContent, CardHeader } from "./components/ui/card";
import { Button } from "./components/ui/button";
import { Loading, Skeleton } from "./components/ui/skeleton";
import { useRoute } from "./hooks/useRoute";
import { useSessionActivity } from "./hooks/useSessionActivity";
import { useSymphonyState } from "./hooks/useSymphonyState";
import { ActivityPage } from "./pages/ActivityPage";
import { HelpPage } from "./pages/HelpPage";
import { InsightsPage } from "./pages/InsightsPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OverviewPage } from "./pages/OverviewPage";
import { QueuePage } from "./pages/QueuePage";
import { RunDetailPage } from "./pages/RunDetailPage";
import { RunsPage } from "./pages/RunsPage";
import { SystemPage } from "./pages/SystemPage";
import { ROUTE_TITLES } from "./router";

function SkeletonStatCard() {
  return (
    <Card aria-hidden="true">
      <CardContent className="flex items-start justify-between gap-3 p-4">
        <div className="min-w-0 flex-1 space-y-2.5">
          <Skeleton line width="42%" height={10} />
          <Skeleton width="58%" height={28} radius={6} />
          <Skeleton line width="72%" height={11} />
        </div>
        <Skeleton width={36} height={36} radius={8} />
      </CardContent>
    </Card>
  );
}

function SkeletonTableCard({ rows }: { rows: number }) {
  return (
    <Card aria-hidden="true">
      <CardContent className="space-y-3 px-4 py-4">
        <Skeleton width="34%" height={14} />
        <Skeleton width="58%" height={11} />
        <div className="space-y-2.5 pt-2">
          {Array.from({ length: rows }, (_, index) => (
            <div key={index} className="flex items-center gap-3">
              <Skeleton width={84} height={12} />
              <div className="min-w-0 flex-1">
                <Skeleton height={12} />
              </div>
              <Skeleton width={64} height={20} radius={999} />
              <Skeleton width={72} height={12} />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * First-fetch placeholder: the real shell shape (sidebar/topbar, stat grid,
 * table cards) filled with skeletons. Only shown while there is no data
 * yet — a later poll error keeps the stale shell on screen with its banner.
 */
function LoadingScreen() {
  return (
    <div className="min-h-screen bg-zinc-950">
      <div
        aria-hidden="true"
        className="fixed inset-y-0 left-0 z-40 hidden w-56 flex-col gap-4 border-r border-line bg-panel p-4 lg:flex"
      >
        <div className="flex items-center gap-3">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-panel-raised">
            <Flame className="size-5 text-amber-400" />
          </span>
          <div className="min-w-0 space-y-1.5">
            <p className="truncate text-[15px] leading-tight font-semibold tracking-tight text-zinc-50">
              Ember Symphony
            </p>
            <p className="hidden text-xs leading-tight text-zinc-400 sm:block">
              Operator console
            </p>
          </div>
        </div>
        <div className="space-y-2.5 pt-2">
          <Skeleton width="72%" height={14} radius={6} />
          <Skeleton width="58%" height={14} radius={6} />
          <Skeleton width="66%" height={14} radius={6} />
          <Skeleton width="50%" height={14} radius={6} />
        </div>
      </div>

      <header className="sticky top-0 z-40 border-b border-line bg-zinc-950 lg:hidden">
        <div className="flex h-16 items-center gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3" aria-hidden="true">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-panel-raised">
              <Flame className="size-5 text-amber-400" />
            </span>
            <div className="min-w-0 space-y-1.5">
              <p className="truncate text-[15px] leading-tight font-semibold tracking-tight text-zinc-50">
                Ember Symphony
              </p>
              <p className="hidden text-xs leading-tight text-zinc-400 sm:block">
                Operator console
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="lg:pl-56">
        <main className="mx-auto max-w-[1440px] space-y-4 px-4 py-5 sm:px-6 sm:py-6">
          <Loading label="Loading Symphony state" className="space-y-4">
            <p className="sr-only">Loading Symphony state…</p>
            <h2 className="sr-only">Runtime summary</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              <SkeletonStatCard />
              <SkeletonStatCard />
              <SkeletonStatCard />
              <SkeletonStatCard />
              <SkeletonStatCard />
            </div>
            <div className="space-y-4">
              <SkeletonTableCard rows={3} />
              <SkeletonTableCard rows={2} />
            </div>
          </Loading>
        </main>
      </div>
    </div>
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
        <CardHeader
          className="items-center gap-3 px-8 pt-8"
          icon={
            <span
              aria-hidden="true"
              className="inline-flex size-12 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10"
            >
              <AlertTriangle className="size-6 text-red-300" />
            </span>
          }
          title="Couldn't load Symphony state"
          description={message}
        />
        <CardContent className="flex flex-col gap-3 px-8 pb-8">
          <Button icon={<RefreshCw aria-hidden="true" className="size-4" />} onClick={onRetry}>
            Retry now
          </Button>
          <p className="text-xs text-zinc-400">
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
    error,
    fetchedAt,
    reload,
    refreshNow,
    isRefreshing,
  } = useSymphonyState();
  const route = useRoute();
  const activityEvents = useSessionActivity(data, fetchedAt);

  // Document title + scroll/focus reset on navigation.
  const routeKey = route.name === "runDetail" ? `run:${route.identifier}` : route.name;
  const firstRouteRef = useRef(true);
  useEffect(() => {
    document.title =
      route.name === "runDetail"
        ? `${route.identifier} · Ember Symphony`
        : `${ROUTE_TITLES[route.name]} · Ember Symphony`;
    if (firstRouteRef.current) {
      firstRouteRef.current = false;
      return;
    }
    window.scrollTo(0, 0);
    document.getElementById("main-content")?.focus({ preventScroll: true });
  }, [routeKey, route]);

  if (authStatus === "unauthenticated") return <LoginScreen />;
  if (authStatus === "forbidden") return <AccessDeniedScreen />;
  if (isLoading && !data) return <LoadingScreen />;
  if (!data) {
    return <LoadErrorScreen message={error ?? "Unknown error"} onRetry={() => void reload()} />;
  }

  return (
    <AppShell
      state={data}
      route={route}
      fetchedAt={fetchedAt}
      isRefreshing={isRefreshing}
      onRefresh={() => void refreshNow()}
      error={error}
    >
      {route.name === "overview" && <OverviewPage state={data} />}
      {route.name === "runs" && <RunsPage state={data} />}
      {route.name === "runDetail" && (
        <RunDetailPage state={data} identifier={route.identifier} />
      )}
      {route.name === "queue" && <QueuePage state={data} />}
      {route.name === "insights" && <InsightsPage state={data} />}
      {route.name === "activity" && <ActivityPage events={activityEvents} />}
      {route.name === "system" && <SystemPage state={data} fetchedAt={fetchedAt} />}
      {route.name === "help" && <HelpPage />}
      {route.name === "notFound" && <NotFoundPage pathname={route.pathname} />}
    </AppShell>
  );
}
