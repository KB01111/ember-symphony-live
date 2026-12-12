import { useEffect, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { logout } from "../api/client";
import { operatorUser, type OperatorUser, type SymphonyState } from "../api/types";
import { cn, formatAbsoluteTime, formatRelativeTime } from "../lib/utils";
import type { Route } from "../router";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Flame,
  Gauge,
  LayoutDashboard,
  LogOut,
  Menu,
  Play,
  RefreshCw,
  RotateCcw,
  Server,
  X,
} from "./icons";
import { NavLink } from "./NavLink";
import { ConfigErrorBanner } from "./StatCards";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

function displayName(user: OperatorUser | null): string {
  if (!user) return "Operator";
  return user.name?.trim() || user.login?.trim() || user.email?.trim() || "Operator";
}

function initials(name: string): string {
  return (
    name
      .split(/[\s_-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "O"
  );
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
      <div className="flex items-center gap-2.5">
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
            className="inline-flex size-8 items-center justify-center rounded-full border border-line-strong bg-panel-raised font-mono text-xs font-semibold text-zinc-200"
          >
            {initials(name)}
          </span>
        )}
        <span className="min-w-0">
          <span className="block max-w-[160px] truncate text-sm leading-tight font-medium text-zinc-100">
            {name}
          </span>
          {subtitle ? (
            <span className="block max-w-[160px] truncate text-xs leading-tight text-zinc-400">
              {subtitle}
            </span>
          ) : null}
        </span>
      </div>
      <Button
        variant="ghost"
        size="sm"
        icon={<LogOut aria-hidden="true" className="size-4" />}
        onClick={onLogout}
        disabled={loggingOut}
        aria-label="Log out"
      >
        <span className="hidden sm:inline">
          {loggingOut ? "Logging out…" : "Log out"}
        </span>
      </Button>
    </div>
  );
}

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  routeName: Route["name"];
  count?: number;
}

const NAV_ITEMS: NavItem[] = [
  { label: "Overview", href: "/", icon: LayoutDashboard, routeName: "overview" },
  { label: "Runs", href: "/runs", icon: Play, routeName: "runs" },
  { label: "Queue", href: "/queue", icon: RotateCcw, routeName: "queue" },
  { label: "Insights", href: "/insights", icon: Gauge, routeName: "insights" },
  { label: "Activity", href: "/activity", icon: Activity, routeName: "activity" },
  { label: "System", href: "/system", icon: Server, routeName: "system" },
  { label: "Help", href: "/help", icon: BookOpen, routeName: "help" },
];

function isCurrent(item: NavItem, route: Route): boolean {
  if (route.name === "runDetail") return item.routeName === "runs";
  return item.routeName === route.name;
}

const navLinkClasses =
  "flex items-center gap-2.5 rounded-md px-2.5 text-sm text-zinc-300 transition-colors hover:bg-zinc-800/40 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-panel";

function NavList({
  route,
  counts,
  onNavigate,
  itemClassName,
}: {
  route: Route;
  counts: Record<string, number | undefined>;
  onNavigate?: () => void;
  itemClassName: string;
}) {
  return (
    <ul className="space-y-1">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const count = counts[item.routeName];
        const current = isCurrent(item, route);
        return (
          <li key={item.routeName}>
            <NavLink
              href={item.href}
              current={current}
              onNavigate={onNavigate}
              className={cn(navLinkClasses, itemClassName)}
              activeClassName="bg-panel-raised font-medium text-zinc-50 hover:bg-panel-raised hover:text-zinc-50"
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span className="flex-1">{item.label}</span>
              {count != null && count > 0 ? (
                <Badge
                  tone={item.routeName === "queue" ? "warning" : "neutral"}
                  count={count}
                />
              ) : null}
            </NavLink>
          </li>
        );
      })}
    </ul>
  );
}

function Brand({ onClick }: { onClick?: () => void }) {
  return (
    <NavLink
      href="/"
      onNavigate={onClick}
      className="flex min-w-0 items-center gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
      aria-label="Ember Symphony — Overview"
    >
      <span
        aria-hidden="true"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-panel-raised"
      >
        <Flame className="size-5 text-amber-400" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[15px] leading-tight font-semibold tracking-tight text-zinc-50">
          Ember Symphony
        </span>
        <span className="hidden text-xs leading-tight text-zinc-400 sm:block">
          Operator console
        </span>
      </span>
    </NavLink>
  );
}

export interface AppShellProps {
  state: SymphonyState;
  route: Route;
  fetchedAt: Date | null;
  isRefreshing: boolean;
  onRefresh: () => void;
  /** Last poll error message; null when the last poll succeeded. */
  error: string | null;
  children: ReactNode;
}

/**
 * Persistent app chrome: sidebar on `lg+`, topbar + collapsible nav below.
 * Owns logout state and the stale/action/config banners so every page
 * shows them identically. Pages render inside `<main id="main-content">`
 * and own their `<h1>`.
 */
export function AppShell({
  state,
  route,
  fetchedAt,
  isRefreshing,
  onRefresh,
  error,
  children,
}: AppShellProps) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const user = operatorUser(state);
  const isStale = error !== null;
  const bannerError = actionError ?? error;

  useEffect(() => {
    setMenuOpen(false);
  }, [route]);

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

  const counts: Record<string, number | undefined> = {
    runs: state.counts?.running ?? state.running.length,
    queue: state.counts?.retrying ?? state.retrying.length,
  };

  const statusBadge = (
    <span
      className="inline-flex items-center gap-2 text-xs font-medium"
      role="status"
      aria-label={
        isStale
          ? "Connection stale — showing last known state"
          : "Live — polling every 3 seconds"
      }
    >
      {isStale ? (
        <Badge tone="warning" dot>
          Stale
        </Badge>
      ) : (
        <Badge tone="success" live>
          Live
        </Badge>
      )}
      {fetchedAt ? (
        <span className="font-normal text-zinc-400 tabular-nums">
          updated {formatRelativeTime(fetchedAt.toISOString())}
        </span>
      ) : null}
    </span>
  );

  const refreshButton = (
    <Button
      variant="secondary"
      size="sm"
      icon={<RefreshCw aria-hidden="true" className="size-4" />}
      loading={isRefreshing}
      onClick={onRefresh}
      aria-label="Refresh Symphony state now"
    >
      <span className="hidden sm:inline">
        {isRefreshing ? "Refreshing…" : "Refresh"}
      </span>
    </Button>
  );

  return (
    <div className="min-h-screen bg-zinc-950">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Sidebar (lg+) */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-56 flex-col border-r border-line bg-panel lg:flex">
        <div className="p-4 pb-2">
          <Brand />
        </div>
        <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-2">
          <NavList route={route} counts={counts} itemClassName="min-h-9 py-1.5" />
        </nav>
        <div className="space-y-3 border-t border-line p-3">
          <div className="flex items-center justify-between gap-2">
            {statusBadge}
          </div>
          {refreshButton}
          <div className="border-t border-line pt-3">
            <UserArea user={user} onLogout={() => void handleLogout()} loggingOut={loggingOut} />
          </div>
        </div>
      </aside>

      <div className="lg:pl-56">
        {/* Topbar (<lg) */}
        <header className="sticky top-0 z-40 border-b border-line bg-zinc-950 lg:hidden">
          <div className="flex h-16 items-center gap-3 px-4 sm:px-6">
            <Brand onClick={() => setMenuOpen(false)} />
            <div className="ml-auto flex items-center gap-2 sm:gap-3">
              <span className="hidden md:inline-flex">{statusBadge}</span>
              {refreshButton}
              <Button
                variant="ghost"
                size="md"
                icon={
                  menuOpen ? (
                    <X aria-hidden="true" className="size-5" />
                  ) : (
                    <Menu aria-hidden="true" className="size-5" />
                  )
                }
                onClick={() => setMenuOpen((open) => !open)}
                aria-expanded={menuOpen}
                aria-controls="primary-nav-mobile"
                aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
              />
            </div>
          </div>
          {menuOpen ? (
            <nav
              id="primary-nav-mobile"
              aria-label="Primary"
              className="border-t border-line bg-panel px-3 py-2"
            >
              <NavList
                route={route}
                counts={counts}
                onNavigate={() => setMenuOpen(false)}
                itemClassName="min-h-11 py-2"
              />
              <div className="mt-2 flex items-center justify-between border-t border-line px-2.5 py-3">
                <UserArea
                  user={user}
                  onLogout={() => void handleLogout()}
                  loggingOut={loggingOut}
                />
              </div>
            </nav>
          ) : null}
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto max-w-[1440px] space-y-4 px-4 py-5 outline-none sm:px-6 sm:py-6"
        >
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

          <ConfigErrorBanner state={state} />

          {children}

          <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 pb-4 font-mono text-[11px] text-zinc-500">
            <span>GET /api/v1/state</span>
            <span aria-hidden="true">·</span>
            <span>polls every 3s</span>
            {state.generated_at ? (
              <>
                <span aria-hidden="true">·</span>
                <span title={formatAbsoluteTime(state.generated_at)}>
                  generated {formatRelativeTime(state.generated_at)}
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
    </div>
  );
}
