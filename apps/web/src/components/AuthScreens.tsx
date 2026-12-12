import { Flame, Github, ShieldAlert } from "./icons";
import { Card, CardContent, CardHeader } from "./ui/card";
import { cn } from "../lib/utils";

/**
 * The AffectUI Button renders a real <button> only, so the auth screens'
 * plain navigation anchors (which must stay <a href>) mirror its look
 * through this local class helper. Heights, padding, font size and radius
 * follow the Button tokens: md = 40px / 16px / 14px / 12px radius,
 * lg = 48px / 20px / 15px / 14px radius.
 */
function anchorButtonClasses(
  variant: "default" | "secondary",
  size: "default" | "lg",
): string {
  return cn(
    "inline-flex items-center justify-center gap-2 whitespace-nowrap text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
    variant === "default"
      ? "bg-zinc-100 text-zinc-900 shadow-sm hover:bg-zinc-200 active:bg-zinc-300"
      : "border border-line-strong bg-panel-raised text-zinc-100 shadow-sm hover:bg-zinc-800 hover:border-zinc-600 active:bg-zinc-800/80",
    size === "lg" ? "h-12 rounded-[14px] px-5 text-[15px]" : "h-10 rounded-xl px-4",
  );
}

function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-12 items-center justify-center rounded-xl border border-line-strong bg-panel-raised",
        className,
      )}
    >
      <Flame className="size-6 text-amber-400" />
    </span>
  );
}

export function LoginScreen() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 py-10">
      <Card className="w-full max-w-md text-center shadow-2xl">
        <CardHeader
          className="items-center gap-3 px-8 pt-8"
          icon={<BrandMark />}
          title="Ember Symphony"
          description="Sign in with GitHub to operate Symphony"
        />
        <CardContent className="px-8 pb-8">
          <a
            href="/auth/login"
            className={cn(anchorButtonClasses("default", "lg"), "w-full")}
          >
            <Github aria-hidden="true" />
            Continue with GitHub
          </a>
          <p className="mt-5 text-xs leading-relaxed text-zinc-500">
            Access is restricted to authorized operators. You&apos;ll be
            redirected back here after signing in.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}

export function AccessDeniedScreen() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 py-10">
      <Card
        className="w-full max-w-md border-red-500/30 text-center shadow-2xl"
        role="alert"
      >
        <CardHeader
          className="items-center gap-3 px-8 pt-8"
          icon={
            /* EmptyState-style icon tile (44px, 12px radius, 20px glyph), tinted for the denied state. */
            <span
              aria-hidden="true"
              className="inline-flex size-11 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10"
            >
              <ShieldAlert className="size-5 text-red-300" />
            </span>
          }
          title="Access denied"
          description="Your GitHub account signed in successfully, but it is not authorized to operate this Symphony instance. Ask an operator to add you to the allowlist, or sign in with a different account."
        />
        <CardContent className="flex flex-col gap-3 px-8 pb-8 sm:flex-row">
          <a href="/" className={cn(anchorButtonClasses("secondary", "default"), "flex-1")}>
            Try again
          </a>
          <a
            href="/auth/login"
            className={cn(anchorButtonClasses("default", "default"), "flex-1")}
          >
            <Github aria-hidden="true" />
            Different account
          </a>
        </CardContent>
      </Card>
    </main>
  );
}
