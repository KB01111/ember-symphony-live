# @symphony/server

HTTP extension (SPEC §13.7) + host process for Symphony: loads `WORKFLOW.md`,
wires tracker/workspace/agent/orchestrator together, and serves the
OAuth-gated dashboard API.

## Framework decision: `node:http` inside Effect (not `@effect/platform` HttpServer)

The task asked for Effect's `@effect/platform` HttpServer, consulted via
Context7 first. Context7's current Effect docs describe the **v4** API,
where HTTP moved from `@effect/platform` (`HttpServer`, `HttpApp`,
`HttpRouter` …) into `effect/http` with a registration-layer router —
i.e. the v3 surface this codebase would otherwise target no longer matches
the published docs, and pinning to one side of that migration from a green
field is fragile. The task explicitly allows the fallback, so the HTTP
layer is plain `node:http`:

- `src/server.ts` exports `createHttpApp(deps)` returning a standard
  `(req, res) => Promise<void>` node handler (plus `createHttpServer`).
- `src/main.ts` runs it inside `NodeRuntime.runMain(Effect.scoped(...))`:
  the server is acquired/released with `Effect.acquireRelease`, the
  orchestrator start/stop are run/forked as Effects when the sibling
  package returns them, shutdown is an Effect `Deferred` resolved from
  SIGTERM/SIGINT, and scope finalizers close the server and stop the
  orchestrator.

This keeps every route testable with plain `fetch` against an ephemeral
port (see `test/server.test.ts`) and isolates the Effect HTTP question to
one file if a migration is wanted later.

## Routes

All errors use the envelope `{ "error": { "code", "message" } }`.

| Route | Auth | Behaviour |
| --- | --- | --- |
| `GET /healthz` | no | `{status:"ok"}` |
| `GET /auth/login` | no | 503 `oauth_not_configured` until `GITHUB_CLIENT_ID/SECRET` set; else `oauth_state`+`oauth_verifier` cookies (HttpOnly, SameSite=Lax, 600s) and 302 to GitHub (`read:user`, PKCE S256, `redirect_uri` derived from Host / `x-forwarded-*`) |
| `GET /auth/callback` | no | verifies state (constant-time) + PKCE verifier, exchanges code, fetches `/user`, enforces the allowlist (403 `forbidden`; fail-closed when both lists empty), upserts the user, creates a session (32-byte token cookie `sid`, only its sha256 stored, 12h), clears OAuth cookies, 302 `/` |
| `POST /auth/logout` | cookie | deletes the session, clears `sid`, 302 `/auth/login` |
| `GET /` | yes (else 302 login) | `WEB_DIST_DIR/index.html`, or a minimal inline fallback page |
| `GET /assets/*` | no | static files from `WEB_DIST_DIR` with a traversal guard |
| `GET /api/v1/state` | yes (else 401 `unauthorized`) | §13.7.2 shape (see `toStateResponse` in `server.ts`) |
| `GET /api/v1/:identifier` | yes | running/retrying entry for the identifier, else 404 `issue_not_found` |
| `POST /api/v1/refresh` | yes | `orchestrator.requestPoll()` → 202 `{queued, coalesced, requested_at, operations:["poll","reconcile"]}` |

Wrong methods on known paths return 405 with the same envelope.

## Configuration (env)

- `WORKFLOW_PATH` (default `./WORKFLOW.md`; a positional CLI arg wins, §17.7)
- `PORT` (else `server.port` from WORKFLOW.md, else `8080`); binds `0.0.0.0`
- `DATABASE_URL` — when unset, an in-memory `MemorySessionStore` is used
  (sessions don't survive restart). With Postgres, the tables in
  `src/db.ts` (`users`, `sessions`, `run_events`) must already exist —
  this package exports the Drizzle schema but ships no migration runner.
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`
- `ALLOWED_GITHUB_LOGINS` / `ALLOWED_GITHUB_USER_IDS` — comma-separated
  allowlists (also accepted as `ALLOWED_LOGINS` / `ALLOWED_USER_IDS`).
  Both empty ⇒ nobody can log in (fail-closed).
- `SESSION_SECRET` — accepted for symmetry/future signing; session tokens
  are currently random opaque values stored only as sha256 hashes.
- `SECURE_COOKIES` — defaults to true when `NODE_ENV=production`.
- `WEB_DIST_DIR` — dashboard build output (e.g. `apps/web/dist`).

## Sibling packages

Wired against the real workspace APIs (see `packages/*/src`):

- `@symphony/core`: `parseWorkflow` + `resolveConfig` (used by
  `WorkflowStore`), `WorkspaceManager(root, hooks, logger)`,
  `createLogger`.
- `@symphony/orchestrator`: `Orchestrator({tracker, workspaces,
  agentRunner, configProvider: () => store.current(), logger, onEvent})`
  with sync `snapshot()` / `requestPoll()` and async `start()` / `stop()`.
  `toStateResponse` in `server.ts` maps its `OrchestratorSnapshot`
  (camelCase rows) onto the §13.7.2 snake_case shape; `config_error` comes
  from `snapshot.configError` and `last_tick_at` from `lastTickAt`.
- `@symphony/tracker-github`: `GitHubTrackerAdapter({provider, env, logger})`
  (built only when the resolved `trackerKind` is `"github"`, else a fatal
  `unsupported_tracker_kind`).
- `@symphony/agent-codex`: `CodexAgentRunner({configProvider: () =>
  store.current(), workspaceManager, env, logger, secretEnvNames,
  onEvent})` — per-attempt config comes from `RunAttemptInput.config`,
  which the orchestrator supplies from its `configProvider`; the runner's
  own provider is the fallback, so workflow reloads apply without
  recreating the runner.

## Tests

`pnpm --filter @symphony/server test` — vitest, real node HTTP server on an
ephemeral port + injected GitHub `fetch` (no network, no DB):
healthz, 401 gating, login redirect + PKCE cookies, 503 when OAuth is
unconfigured, bad-state 400, non-allowlisted 403, allowed login → `sid`
cookie → `/api/v1/state` shape, refresh 202 passthrough, unknown identifier
404, logout clearing — plus `auth.ts` and `WorkflowStore` unit tests.
