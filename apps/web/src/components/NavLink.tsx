import type { MouseEvent, ReactNode } from "react";
import { navigate } from "../hooks/useRoute";
import { cn } from "../lib/utils";

/**
 * Internal navigation link. Intercepts only plain left-clicks (no
 * modifier keys, no target/_blank) so Cmd/Ctrl/middle-click still open a
 * new tab through the native `<a href>` behavior.
 */
export function NavLink({
  href,
  current,
  className,
  activeClassName,
  onNavigate,
  children,
  ...rest
}: {
  href: string;
  /** Marks this link as the current page (aria-current="page" + active styling). */
  current?: boolean;
  className?: string;
  activeClassName?: string;
  /** Called after handling a click (e.g. to close the mobile nav panel). */
  onNavigate?: () => void;
  children: ReactNode;
} & Omit<React.ComponentPropsWithoutRef<"a">, "href" | "onClick">) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(href);
    onNavigate?.();
  };

  return (
    <a
      href={href}
      aria-current={current ? "page" : undefined}
      onClick={handleClick}
      className={cn(className, current && activeClassName)}
      {...rest}
    >
      {children}
    </a>
  );
}
