import { useEffect, useState } from "react";
import { parseRoute, type Route } from "../router";

/**
 * The only place that touches `window.history`/`popstate`. `navigate`
 * pushes a new entry and dispatches a synthetic `popstate` so `useRoute`
 * subscribers update without a page reload.
 */
export function navigate(to: string): void {
  if (window.location.pathname + window.location.search === to) return;
  window.history.pushState(null, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.pathname));

  useEffect(() => {
    const onPopState = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  return route;
}
