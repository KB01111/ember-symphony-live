/**
 * Tiny pathname router — pure parsing only (DOM/history lives in
 * `hooks/useRoute.ts`). Zero dependencies: the app has eight flat routes,
 * one dynamic segment, and per-route data always comes from the shared
 * polled state, so no loader/outlet machinery is needed.
 */

export type Route =
  | { name: "overview" }
  | { name: "runs" }
  | { name: "runDetail"; identifier: string }
  | { name: "queue" }
  | { name: "insights" }
  | { name: "activity" }
  | { name: "system" }
  | { name: "help" }
  | { name: "notFound"; pathname: string };

/** Strip a single trailing slash (except for the root itself). */
function stripTrailingSlash(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

export function parseRoute(rawPathname: string): Route {
  const pathname = stripTrailingSlash(rawPathname || "/");

  switch (pathname) {
    case "/":
      return { name: "overview" };
    case "/runs":
      return { name: "runs" };
    case "/queue":
      return { name: "queue" };
    case "/insights":
      return { name: "insights" };
    case "/activity":
      return { name: "activity" };
    case "/system":
      return { name: "system" };
    case "/help":
      return { name: "help" };
  }

  if (pathname.startsWith("/runs/")) {
    const segment = pathname.slice("/runs/".length);
    // Exactly one segment: /runs/a/b is not a detail page.
    if (segment && !segment.includes("/")) {
      let identifier = segment;
      try {
        identifier = decodeURIComponent(segment);
      } catch {
        // Malformed escape — keep the raw segment.
      }
      if (identifier) return { name: "runDetail", identifier };
    }
  }

  return { name: "notFound", pathname };
}

/** Canonical href for a run detail page. */
export function runHref(identifier: string): string {
  return `/runs/${encodeURIComponent(identifier)}`;
}

/** Human page titles for document.title and headings. */
export const ROUTE_TITLES: Record<Route["name"], string> = {
  overview: "Overview",
  runs: "Runs",
  runDetail: "Run",
  queue: "Queue",
  insights: "Insights",
  activity: "Activity",
  system: "System",
  help: "Help",
  notFound: "Page not found",
};
