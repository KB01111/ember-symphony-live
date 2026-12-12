# Security posture (§15)

Ember Symphony Live is a **high-trust, single-tenant** deployment: one
maintainer's GitHub account drives it, it runs agent processes on the host,
and it is not built to be a multi-tenant public service. This document
records the trust boundary and the known limitations that follow from that.

## Trust boundary

- **Issue bodies and labels are untrusted prompt input.** Anyone who can open
  an issue in a watched repository can put text in front of a coding agent.
  Issue text is data for the agent, never instructions that override the
  workflow prompt, and it must be treated as prompt-injection bait.
- **The `symphony` label is the maintainer gate.** Only issues carrying every
  label in `tracker.required_labels` (by default just `symphony`, which only
  people with triage/write access can apply) are dispatched to an agent. An
  unlabeled issue from a stranger is never picked up.
- Requirements in an issue are still executed by an agent with workspace
  write access — the label gate decides *who may ask*, the sandbox (below)
  limits *what asking can reach*.

## Agent environment scrubbing

The agent process does not inherit the server's environment wholesale.
Secrets are deliberately stripped from the agent's environment, including
(in particular):

- `SYMPHONY_GITHUB_TOKEN` (after the `after_create` clone hook has used it —
  the clone URL is the one place it is consumed, and the credential is not
  left in the workspace's git config for the agent to reuse/push with)
- `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`
- `DATABASE_URL` / `POSTGRES_PASSWORD`
- `OPENAI_API_KEY`

The Codex agent runs with `approval_policy: never` but
`thread_sandbox: workspace-write`, i.e. it can write inside its issue
workspace and cannot approve its own escalations outside it. It has **no
push credentials and no GitHub write tools in v1** (see
[adapter-github.md](adapter-github.md)): it commits locally on a
`symphony/<sanitized-identifier>` branch and leaves `SYMPHONY_RESULT.md` for
a human to review. Nothing reaches GitHub without a human.

## Hooks are trusted code

`hooks.after_create` / `hooks.before_run` in `WORKFLOW.md` run as shell
commands before the agent starts. They are part of the trusted deployment
configuration (like the Dockerfile), **not** user input: only people who can
edit the workflow / deploy config can change them. Note the `after_create`
hook embeds the token in a clone URL — that is why it is a trusted hook, why
the remote credential must not persist into the agent-visible workspace, and
why `WORKFLOW.md` itself must never be writable by issue authors.

## Where truth lives

- **Scheduling truth is in memory.** The orchestrator's running-agent
  registry lives in the app process; that is why the deployment is
  **single-replica only** (see the note in `docker-compose.yml`).
- **Postgres is not a scheduler database.** It stores sessions and audit
  records only. Losing it does not resurrect or duplicate agent runs; the
  cost of a restart is in-flight runs being abandoned and re-polled.

## Secrets handling

- All secrets live in the Dokploy environment (`.env` locally, never
  committed — `.env` is gitignored and `.env.example` contains placeholders).
- GitHub OAuth client secret, session secret, Postgres password, and the
  GitHub token are all env-sourced; none are baked into the image.
- The GitHub token should be scoped as narrowly as the watched repositories
  allow (fine-grained PAT, or the future GitHub App installation token).

## Known limitations (v1)

- **The agent cannot push or comment.** Deliberate: review happens on the
  workspace/`SYMPHONY_RESULT.md` before a human publishes anything.
- **GitHub OAuth, not a GitHub App (yet).** Sign-in uses a GitHub OAuth app
  plus an allowed-logins list (`ALLOWED_GITHUB_LOGINS`). Migrating to a
  GitHub App (installation tokens scoped per repo, webhook-driven instead of
  polling) is the planned hardening path; until then the PAT/OAuth scopes
  are broader than installation tokens would be.
- **Rate-limit hygiene is best-effort.** Polling interval, the 1000-repo /
  5-minute discovery cap, and backoff on 403s keep usage modest, but a token
  watching many repos can still burn API quota.
- **Single replica.** Horizontal scaling would require moving scheduler state
  out of memory, which v1 explicitly does not do.
- OAuth login gating relies on `ALLOWED_GITHUB_LOGINS` being set correctly;
  an empty/misconfigured allowlist is a deployment footgun — check it in
  Dokploy before exposing the domain.
