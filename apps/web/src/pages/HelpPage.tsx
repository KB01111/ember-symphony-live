import type { ReactNode } from "react";
import { ExternalLink } from "../components/icons";
import { NavLink } from "../components/NavLink";

/** Help (`/help`): how dispatch, polling, and refresh work. */

const codeChip =
  "rounded border border-line-strong bg-panel-raised px-1.5 py-0.5 font-mono text-xs text-zinc-200";
const proseLink =
  "text-sm text-emerald-300 hover:text-emerald-200 hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950";
const heading = "mb-2 text-base font-semibold text-zinc-50";
const body = "text-sm leading-6 text-zinc-300";
const section = "mt-8 border-t border-line pt-6";
const lead = "font-medium text-zinc-50";

const endpoints: Array<{ term: string; description: string }> = [
  {
    term: "GET /api/v1/state",
    description:
      "The full live snapshot the dashboard renders: running runs, the retry queue, aggregate counts, tokens, runtime, and configuration status.",
  },
  {
    term: "POST /api/v1/refresh",
    description:
      "Queues an immediate poll and reconciliation cycle, instead of waiting for the next scheduled poll.",
  },
  {
    term: "GET /api/v1/:identifier",
    description: "Live state for a single run, addressed by its issue identifier.",
  },
  {
    term: "GET /healthz",
    description: "A lightweight liveness check for the daemon.",
  },
];

const faqs: Array<{ question: string; answer: ReactNode }> = [
  {
    question: "Why does it say \u201CStale\u201D?",
    answer: (
      <>
        The last poll failed, so the dashboard is showing the last state it successfully
        received rather than pretending it is live. Give it a moment to poll again, or
        use Refresh to try immediately.
      </>
    ),
  },
  {
    question: "What does a configuration-error banner mean?",
    answer: (
      <>
        The daemon is still reporting state, but it could not load its workflow
        configuration cleanly, so new dispatches may be paused. Check{" "}
        <code className={codeChip}>WORKFLOW.md</code> for the reported problem and the
        server logs for detail, fix the configuration, then refresh.
      </>
    ),
  },
  {
    question: "Why did my finished run disappear?",
    answer: (
      <>
        The dashboard keeps no history. Once a run leaves the live state it drops off
        the Running and Queue lists. The result of the work is in{" "}
        <code className={codeChip}>SYMPHONY_RESULT.md</code> in the run&apos;s isolated
        workspace, ready for human review.
      </>
    ),
  },
  {
    question: "I got a login page",
    answer: (
      <>
        Access is gated by GitHub sign-in plus an operator allowlist. If you signed in
        but were turned away, your GitHub account is not on the allowlist for this
        instance — sign in with an authorized account, or ask an operator to add yours.
      </>
    ),
  },
  {
    question: "Why is there no per-run token usage?",
    answer: (
      <>
        The daemon only reports token totals aggregated across all sessions. Individual
        runs do not carry their own token counts, so there is nothing per-run to show.
      </>
    ),
  },
];

export function HelpPage() {
  return (
    <div className="max-w-3xl">
      <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Help</h1>
      <p className="mt-1 text-sm leading-6 text-zinc-400">
        How a run starts, what each page is telling you, and what to do when something
        looks off.
      </p>

      <section className="mt-8">
        <h2 className={`${heading} mt-8 first:mt-0`}>How a run starts</h2>
        <p className={body}>
          Label a GitHub issue <code className={codeChip}>symphony</code> and the daemon
          picks it up on its next poll of the tracked repositories. It clones the repo
          into an isolated workspace, a coding agent works the issue there, and leaves{" "}
          <code className={codeChip}>SYMPHONY_RESULT.md</code> behind for human review.
          Nothing is pushed automatically — merging or following up on the result stays a
          human decision.
        </p>
        <p className={`${body} mt-3`}>
          Labels themselves are managed in GitHub, as described in{" "}
          <a
            href="https://docs.github.com/en/issues/using-labels-and-milestones-to-track-work/managing-labels"
            target="_blank"
            rel="noopener noreferrer"
            className={proseLink}
          >
            GitHub&apos;s documentation on managing labels
            <ExternalLink
              aria-hidden="true"
              className="ml-1 inline size-3.5 align-[-2px]"
            />
          </a>
          .
        </p>
      </section>

      <section className={section}>
        <h2 className={heading}>What you&apos;re seeing</h2>
        <div className="space-y-3">
          <p className={body}>
            <strong className={lead}>
              <NavLink href="/runs" className={proseLink}>
                Running
              </NavLink>
            </strong>{" "}
            lists the live agent sessions — one row per run currently being worked on.
          </p>
          <p className={body}>
            <strong className={lead}>
              <NavLink href="/queue" className={proseLink}>
                Queue
              </NavLink>
            </strong>{" "}
            lists runs waiting to retry after a failed or blocked attempt, with the
            attempt number and how long until the next try is due.
          </p>
          <p className={body}>
            <strong className={lead}>
              <NavLink href="/" className={proseLink}>
                Overview
              </NavLink>
            </strong>{" "}
            counts, token totals, and runtime figures are aggregates over the daemon&apos;s
            lifetime snapshot, not figures for the runs currently on screen.
          </p>
          <p className={body}>
            The dashboard polls state every 3 seconds. Refresh queues an immediate poll
            and reconciliation cycle, so you don&apos;t have to wait for the next
            scheduled poll.
          </p>
        </div>
      </section>

      <section className={section}>
        <h2 className={heading}>Endpoints</h2>
        <p className={body}>
          The dashboard reads everything from the daemon over these routes:
        </p>
        <dl className="mt-4 space-y-4">
          {endpoints.map((endpoint) => (
            <div
              key={endpoint.term}
              className="flex flex-col gap-1 sm:flex-row sm:gap-6"
            >
              <dt className="shrink-0 font-mono text-sm text-zinc-100 sm:w-56">
                {endpoint.term}
              </dt>
              <dd className="text-sm leading-6 text-zinc-300 sm:flex-1">
                {endpoint.description}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={section}>
        <h2 className={heading}>Troubleshooting</h2>
        <div>
          {faqs.map((faq) => (
            <details key={faq.question} className="border-b border-line py-3">
              <summary className="cursor-pointer text-sm font-medium text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950">
                {faq.question}
              </summary>
              <p className="mt-2 text-sm leading-6 text-zinc-300">{faq.answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section className={section}>
        <h2 className={heading}>Keyboard &amp; navigation</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-zinc-300 marker:text-zinc-400">
          <li>
            The &ldquo;Skip to main content&rdquo; link is first in the page order — Tab
            to it and activate it to jump straight past the navigation.
          </li>
          <li>
            Navigation items are real links. A plain click navigates in place;
            Cmd/Ctrl-click (or middle-click) opens the page in a new tab, because only
            plain clicks are intercepted.
          </li>
          <li>
            The troubleshooting questions above are native disclosures: Tab to one and
            press Enter to expand or collapse it.
          </li>
        </ul>
      </section>
    </div>
  );
}
