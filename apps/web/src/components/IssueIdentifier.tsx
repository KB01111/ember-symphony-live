import { issueUrl, type RetryingEntry, type RunningEntry } from "../api/types";
import { navigate } from "../hooks/useRoute";
import { cn } from "../lib/utils";
import { ExternalLink } from "./icons";

interface IssueIdentifierProps {
  entry: RunningEntry | RetryingEntry;
  /**
   * When provided, the identifier text links to the internal run detail
   * page; the tracker URL (if any) becomes a secondary icon link.
   * Without it, the identifier links straight to the tracker.
   */
  detailHref?: string;
}

const linkClasses = cn(
  "group inline-flex min-h-8 items-center gap-1 font-mono text-[13px] font-medium text-emerald-300",
  "hover:text-emerald-200 hover:underline hover:underline-offset-4",
  "focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950",
);

/** Issue identifier, linked to run detail and/or the tracker when URLs exist. */
export function IssueIdentifier({ entry, detailHref }: IssueIdentifierProps) {
  const identifier = entry.issue_identifier;
  const url = issueUrl(entry);

  if (detailHref) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <a
          href={detailHref}
          aria-label={`View run ${identifier}`}
          className={linkClasses}
          onClick={(event) => {
            if (
              event.button === 0 &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              navigate(detailHref);
            }
          }}
        >
          {identifier}
        </a>
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${identifier} in the tracker (opens in a new tab)`}
            className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-sm text-zinc-500 transition-colors hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
          >
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        ) : null}
      </span>
    );
  }

  if (!url) {
    return (
      <span className="font-mono text-[13px] font-medium text-zinc-100">
        {identifier}
      </span>
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open ${identifier} in the tracker (opens in a new tab)`}
      className={linkClasses}
    >
      {identifier}
      <ExternalLink
        aria-hidden="true"
        className="size-3 text-zinc-500 transition-colors group-hover:text-emerald-300"
      />
    </a>
  );
}
