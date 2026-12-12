import type { HTMLAttributes } from "react";
import { cn } from "../../lib/utils";

const badgeVariants = {
  variant: {
    default: "border-transparent bg-zinc-100 text-zinc-900",
    secondary: "border-transparent bg-zinc-800 text-zinc-200",
    outline: "border-line-strong bg-transparent text-zinc-300",
    success:
      "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    warning: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    destructive: "border-red-500/30 bg-red-500/10 text-red-300",
    info: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  },
} as const;

export type BadgeVariant = keyof typeof badgeVariants.variant;

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

function Badge({ className, variant = "secondary", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap [&_svg]:size-3",
        badgeVariants.variant[variant],
        className,
      )}
      {...props}
    />
  );
}

/**
 * Map a tracker/orchestrator state name to a badge variant. Matching is
 * case-insensitive and substring-based so provider state names ("In
 * Progress", "Human Review", "Blocked", …) get sensible colours without
 * hard-coding the provider's enum.
 */
export function stateBadgeVariant(state: string | null | undefined): BadgeVariant {
  if (!state) return "secondary";
  const s = state.trim().toLowerCase();
  if (
    s.includes("progress") ||
    s.includes("running") ||
    s.includes("active") ||
    s.includes("review") ||
    s.includes("doing")
  ) {
    return "success";
  }
  if (
    s.includes("block") ||
    s.includes("fail") ||
    s.includes("error") ||
    s.includes("stall")
  ) {
    return "destructive";
  }
  if (
    s.includes("retry") ||
    s.includes("queue") ||
    s.includes("wait") ||
    s.includes("pending")
  ) {
    return "warning";
  }
  if (s.includes("done") || s.includes("closed") || s.includes("complete")) {
    return "info";
  }
  return "secondary";
}

export { Badge, badgeVariants };
