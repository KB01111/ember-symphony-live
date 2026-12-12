# GitHub tracker adapter (§11.2 profile)

The tracker behind `tracker.kind: github` (`packages/tracker-github`) maps
GitHub Issues onto the spec's normalized issue model. This document records
the profile decisions so behavior is reviewable without reading the code.

## Provider configuration

```yaml
tracker:
  kind: github
  provider:
    token: "$SYMPHONY_GITHUB_TOKEN"   # "$VAR" expansion, see below
    repositories: []                  # [] = discovery mode, see below
    # apiBaseUrl: https://api.github.com   # optional override (GHES/tests)
  required_labels: [symphony]
  active_states: [open]
  terminal_states: [closed]
```

| Key | Meaning |
|---|---|
| `token` | GitHub token. Written as `"$SYMPHONY_GITHUB_TOKEN"` so the YAML `$VAR` expansion resolves it from the server environment at load time; the literal value never sits in `WORKFLOW.md`. If the expanded value is empty, the adapter falls back to the `SYMPHONY_GITHUB_TOKEN` environment variable directly. Validated at startup: a missing/empty token is a config error, not a silent unauthenticated client. |
| `repositories` | Explicit allowlist of `owner/repo` slugs to poll. Empty (`[]`) means **discovery mode**: enumerate the token's (or signed-in user's) accessible repositories and watch those. Discovery results are cached for 5 minutes with a hard cap of 1000 repositories per sweep so a token with huge access cannot amplify polling into a GitHub rate-limit problem. Use an explicit list in production to keep this deterministic. |
| `apiBaseUrl` | Optional base URL override (GitHub Enterprise / test fixtures). Defaults to `https://api.github.com`. |

## Identity mapping

GitHub has no global issue id like Linear's, so the adapter synthesizes one:

| Normalized field | GitHub source |
|---|---|
| `id` | numeric issue id (unique per issue) — stable across renames |
| `identifier` | `owner/repo#n` (e.g. `KB01111/ember-symphony-live#42`) — human-readable, also used by the clone hook to derive the repo slug |
| `title` | issue title |
| `description` | issue body (markdown, may be empty) |
| `state` | see state mapping below |
| `labels` | label names |
| `priority` | derived from labels, see below |
| `assignee` / `updatedAt` | GitHub assignee login / `updated_at` |
| `native_ref` | the issue's canonical `html_url`, so the web UI can deep-link out to GitHub |
| `blocked_by` | always `[]` — never invented; GitHub issues have no native blocking graph in this profile |

`identifier` is a display/routing handle, not a branch name: anything using it
as a git ref must sanitize `/`, `#`, etc. first (see the production
`WORKFLOW.md` prompt).

## State mapping

GitHub only has `open` / `closed`, so workflows declare exactly that:

- `active_states: [open]`
- `terminal_states: [closed]`

There is no "in progress" state to infer from GitHub itself; agent runs are
tracked orchestrator-side, not by mutating issue state.

## Dispatchability

An issue is dispatchable when **all** of the following hold:

1. Its state is in `active_states` (`open`).
2. It carries every label in `required_labels` (the `symphony` label is the
   maintainer gate — see [SECURITY.md](SECURITY.md)).
3. It does **not** carry the `blocked` label.
4. It is not a pull request. The issues API returns PRs too
   (`pull_request` key present); those are filtered out — Symphony works on
   issues, never directly on PRs.

## Priority from labels

GitHub has no priority field in this profile, so priority is read from labels,
first match wins:

- `p1` / `priority:p1` → highest
- `p2` / `priority:p2`
- `p3` / `priority:p3`
- `p4` / `priority:p4` → lowest
- no priority label → default (lowest) priority

## Pagination, discovery, and rate limits

- Issue listing paginates (`per_page=100`, follow `Link` headers) until the
  repo is exhausted; counts are not assumed.
- Discovery mode is capped (1000 repos) and cached (5 min) as described above.
- Polling is driven by `polling.interval_ms` in the workflow (30 s in both
  shipped workflows). 304/ETag handling and deferring to GitHub's
  `X-RateLimit-*` headers are the adapter's job; on a 403 rate-limit response
  the poll backs off instead of hammering.

## Agent tools

**None in v1.** The adapter exposes no GitHub write tools to the agent
(no commenting, labeling, or closing issues, and no push credentials — see
the `after_create` clone hook design in the production workflow and
[SECURITY.md](SECURITY.md)). All GitHub interaction is read-only polling;
anything that changes GitHub state is done by a human reviewing
`SYMPHONY_RESULT.md` in the workspace.

## Errors

| Condition | Surface |
|---|---|
| Empty/missing token after `$VAR` expansion and env fallback | startup validation error |
| Unknown `tracker.kind` (e.g. a Linear block before that adapter exists) | `unsupported_tracker_kind` validation error |
| 401 from GitHub | poll error, logged with repo; no dispatch |
| 403 rate-limit | poll deferred/backed off; existing runs unaffected |
| 404 on a repo in the allowlist | that repo skipped, error logged; other repos keep polling |
| Malformed provider config (wrong types, bad slug) | workflow validation error naming the field |

Validation errors are raised when the workflow is loaded and name the
offending field, rather than failing obscurely on the first poll.
