import { NavLink } from "../components/NavLink";

/** Client 404 (`*`), rendered inside the app shell. */
export function NotFoundPage({ pathname }: { pathname: string }) {
  return (
    <>
      <p className="font-mono text-xs text-zinc-400">404</p>
      <h1 className="mt-2 text-xl font-semibold tracking-tight text-zinc-50">
        Page not found
      </h1>
      <p className="mt-1 max-w-md text-sm leading-6 text-zinc-400">
        The page{" "}
        <code className="break-all rounded border border-line-strong bg-panel-raised px-1.5 py-0.5 font-mono text-xs text-zinc-200">
          {pathname}
        </code>{" "}
        doesn&apos;t exist or has moved. Check the address for a typo, or head back to a
        page that does.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <NavLink
          href="/"
          className="inline-flex h-10 items-center rounded-xl bg-zinc-100 px-4 text-sm font-medium text-zinc-900 hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
        >
          Back to Overview
        </NavLink>
        <NavLink
          href="/runs"
          className="inline-flex h-10 items-center rounded-xl border border-line-strong bg-panel-raised px-4 text-sm font-medium text-zinc-100 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
        >
          View runs
        </NavLink>
      </div>
    </>
  );
}
