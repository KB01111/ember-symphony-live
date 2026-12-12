import { Flame, Github, ShieldAlert } from "./icons";
import { buttonClasses } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { cn } from "../lib/utils";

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
        <CardHeader className="items-center gap-3 px-8 pt-8">
          <BrandMark />
          <CardTitle className="text-2xl tracking-tight">
            Ember Symphony
          </CardTitle>
          <CardDescription>
            Sign in with GitHub to operate Symphony
          </CardDescription>
        </CardHeader>
        <CardContent className="px-8 pb-8">
          <a
            href="/auth/login"
            className={cn(buttonClasses("default", "lg"), "w-full")}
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
        <CardHeader className="items-center gap-3 px-8 pt-8">
          <span
            aria-hidden="true"
            className="inline-flex size-12 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10"
          >
            <ShieldAlert className="size-6 text-red-300" />
          </span>
          <CardTitle className="text-2xl tracking-tight">
            Access denied
          </CardTitle>
          <CardDescription>
            Your GitHub account signed in successfully, but it is not
            authorized to operate this Symphony instance. Ask an operator to
            add you to the allowlist, or sign in with a different account.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 px-8 pb-8 sm:flex-row">
          <a href="/" className={cn(buttonClasses("secondary", "default"), "flex-1")}>
            Try again
          </a>
          <a
            href="/auth/login"
            className={cn(buttonClasses("default", "default"), "flex-1")}
          >
            <Github aria-hidden="true" />
            Different account
          </a>
        </CardContent>
      </Card>
    </main>
  );
}
