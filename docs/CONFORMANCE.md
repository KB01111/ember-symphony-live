# Spec conformance matrix

Maps each section of the Symphony spec (`SPEC-upstream.md`, kept local-only
and gitignored) to the module that implements it and the test file that
proves it. Paths are the monorepo layout: `packages/core`,
`packages/tracker-github`, `packages/agent-codex`, `packages/orchestrator`,
`apps/server`, `apps/web`.

| Spec section | Module | Tests |
|---|---|---|
| §5–6 Workflow config & loading | `packages/core` (config schema, YAML front-matter parsing, `$VAR` expansion) | core config tests (`packages/core`) |
| §5.4 Prompt body templating | `packages/core` (prompt rendering) | core prompt tests (`packages/core`) |
| §7–8 Orchestration / scheduling | `packages/orchestrator` | orchestrator tests (`packages/orchestrator`) |
| §9 Workspace management | `packages/orchestrator` (workspace create/cleanup, hooks) + `packages/core` | workspace tests (`packages/orchestrator`, `packages/core`) |
| §10 Agent (Codex app-server) | `packages/agent-codex` | agent tests (`packages/agent-codex`) |
| §11 Tracker abstraction | `packages/tracker-github` (GitHub profile: [adapter-github.md](adapter-github.md)) | tracker tests (`packages/tracker-github`) |
| §12 Prompt rendering (issue context) | `packages/core` + workflow prompt bodies (`WORKFLOW.md`, `deploy/workflow/WORKFLOW.md`) | core prompt tests; manual check of rendered demo prompt |
| §13.7 HTTP extension (server API, sessions, auth) | `apps/server` | server tests (`apps/server`) |
| §15 Security posture | cross-cutting (env scrubbing in `packages/agent-codex`/`apps/server`, hooks in workflows) | [SECURITY.md](SECURITY.md); server/agent tests for scrubbing |
| §17.7 CLI | operator CLI surface | manual verification (documented in README quickstart) |

## Extensions beyond the spec core

- **Postgres persistence** (`apps/server`): sessions + audit records only.
  Not a scheduler source of truth — see Deviations.
- **GitHub OAuth sign-in** (`apps/server`, `apps/web`): allowed-logins gated
  (`ALLOWED_GITHUB_LOGINS`); the spec's tracker auth is token-based and
  unchanged.
- **Web dashboard** (`apps/web`): read/operate UI over the §13.7 HTTP API.
- **Fake Codex shim** (`tools/fake-codex.mjs`): local demo agent so the
  root `WORKFLOW.md` runs end-to-end without a real Codex install.

## Deviations

1. **`0.0.0.0` bind in the container.** The server binds all interfaces
   inside its container (required for Docker/Dokploy port mapping and the
   `/healthz` healthcheck). Exposure is controlled at the Dokploy/Traefik
   layer, not by binding to loopback in-app.
2. **Postgres is non-authoritative.** Sessions/audit only; the in-memory
   scheduler is the source of truth for running agents. Consequence:
   single-replica deployment only.
3. **Linear tracker is a stub.** A workflow with `tracker.kind: linear`
   (or any kind other than `github`) fails validation with
   `unsupported_tracker_kind` until a Linear adapter is implemented, rather
   than silently doing nothing.
4. **GitHub state model is open/closed only.** No inferred "in progress"
   state; run state lives in the orchestrator (see
   [adapter-github.md](adapter-github.md)).
