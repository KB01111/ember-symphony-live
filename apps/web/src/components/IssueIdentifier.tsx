import { issueUrl, type RetryingEntry, type RunningEntry } from "../api/types";
import { cn } from "../lib/utils";
import { ExternalLink } from "./icons";

interface IssueIdentifierProps {
  entry: RunningEntry | RetryingEntry;
}

/** Issue identifier, linked to the tracker when a URL is present. */
export function IssueIdentifier({ entry }: IssueIdentifierProps) {
  const identifier = entry.issue_identifier;
  const url = issueUrl(entry);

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
      className={cn(
        "group inline-flex items-center gap-1 font-mono text-[13px] font-medium text-emerald-300",
        "hover:text-emerald-200 hover:underline hover:underline-offset-4",
        "focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950",
      )}
    >
      {identifier}
      <ExternalLink
        aria-hidden="true"
        className="size-3 text-zinc-500 transition-colors group-hover:text-emerald-300"
      />
    </a>
  );
}
