<img src="assets/icon.svg" width="64" height="64" alt="">

# Ember Symphony Live

A single-tenant, GitHub-backed implementation of the [Symphony](https://github.com/openai/symphony) orchestration spec: label a GitHub issue `symphony`, and a coding agent (Codex app-server) picks it up in an isolated workspace, works on it, runs the tests, and leaves a `SYMPHONY_RESULT.md` summary for human review. Nothing is pushed or commented back to GitHub automatically in v1 — a human reviews first.

Spec conformance is tracked in [docs/CONFORMANCE.md](docs/CONFORMANCE.md); the GitHub tracker profile is in [docs/adapter-github.md](docs/adapter-github.md); the trust/security model is in [docs/SECURITY.md](docs/SECURITY.md). (The upstream spec, `SPEC-upstream.md`, is kept local-only and gitignored.)

## Architecture

```
GitHub Issues ──poll (label: symphony)──▶ tracker-github ──▶ orchestrator
                                                              │  scheduler,
                                                              │  in-memory
                                          ┌───────────────────┤
                                          ▼                   ▼
                                  workspace per issue   agent-codex
                                  (clone via hook,      (codex app-server,
                                   local branch +        sandbox: workspace-write,
                                   SYMPHONY_RESULT.md)   env scrubbed of secrets)
                                                              │
apps/web (dashboard) ──HTTP/§13.7──▶ apps/server ──▶ Postgres (sessions + audit only)
                                      │
                                      └─▶ GitHub OAuth sign-in (ALLOWED_GITHUB_LOGINS)
```

Monorepo (pnpm + Turborepo): `packages/core` (config/workflow/prompt), `packages/tracker-github`, `packages/agent-codex`, `packages/orchestrator`, `apps/server`, `apps/web`.

## Quickstart — local demo

The root `WORKFLOW.md` is a **local demo** workflow: it uses the fake Codex shim (`tools/fake-codex.mjs`) instead of a real agent, so you can see the whole loop without installing Codex.

```bash
corepack enable
pnpm install
pnpm build
```

Set the required demo env, then start the server (PowerShell shown; use `export …` in bash):

```powershell
$env:FAKE_CODEX_COMMAND = "node tools/fake-codex.mjs"
$env:SYMPHONY_GITHUB_TOKEN = "<token with repo read access>"   # for real issue polling
pnpm --filter @symphony/server dev
```

Or run the production build directly: `node apps/server/dist/main.js`. Then open http://localhost:8080, label an issue `symphony`, and watch the run. `FAKE_CODEX_COMMAND` is **required** for the demo workflow — if it is unset, the `$VAR` expansion yields an empty command and config validation fails loudly (by design).

Other useful commands: `pnpm test`, `pnpm typecheck`, `pnpm dev` (all packages via Turbo).

## Production — Dokploy

The production workflow lives in `deploy/workflow/WORKFLOW.md` (mounted read-only at `/app/workflow`), uses the real `codex app-server`, clones each issue's repo in the `after_create` hook, and runs **one replica only** (the scheduler is in-memory; see `docker-compose.yml`).

1. **Create a GitHub OAuth app** (github.com → Settings → Developer settings → OAuth Apps) with:
   - Name: `Ember Symphony Live`
   - Homepage URL: `https://symphony-live.kbhelios.dpdns.org`
   - Authorization callback URL: `https://symphony-live.kbhelios.dpdns.org/auth/callback`
2. **Set environment variables** in Dokploy (or a local `.env` — see `.env.example` for the full list; the important ones are `SYMPHONY_GITHUB_TOKEN`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`, `ALLOWED_GITHUB_LOGINS=KB01111`, and `POSTGRES_PASSWORD`). `OPENAI_API_KEY` is optional.
3. **Deploy the Compose stack** (`docker-compose.yml`: `db` Postgres 17 + `app` built from the `Dockerfile`, which installs `@openai/codex@0.172.0` in the runtime image).
4. **Point the domain** `symphony-live.kbhelios.dpdns.org` (Traefik in Dokploy) at the app service/port `8080`.

Then label issues `symphony` in the watched repos and review each run's `SYMPHONY_RESULT.md` in its workspace before pushing anything yourself.
