# @symphony/tracker-github

GitHub implementation of the Symphony tracker adapter contract
(SPEC §4.1.1, §11). It is a read-only adapter: it exposes
`fetchIssuesByStates` and `fetchIssuesByIds` and ships no provider-native
agent tools.

## Adapter profile

- **Tracker kind:** `github`
- **Provider keys:**
  - `repositories` — optional `string[]` of `"owner/repo"` scope selectors.
    When empty or missing, the adapter runs in discovery mode (below).
  - `token` — optional string. Core is expected to have already expanded a
    `$VAR` reference; when omitted, the adapter falls back to the
    `SYMPHONY_GITHUB_TOKEN` environment variable, then `GITHUB_TOKEN`.
    An empty value counts as missing.
  - `apiBaseUrl` — optional string, default `https://api.github.com`.
- **Secret environment names:** `SYMPHONY_GITHUB_TOKEN`, `GITHUB_TOKEN`
  (exposed as `secretEnvironmentNames` so hosts can strip them from child
  process environments).
- **Validation errors:** `validateProvider(provider, env)` returns a list of
  problems. A missing token is reported with code `missing_tracker_secret`;
  malformed `repositories` / `apiBaseUrl` values are reported as
  `invalid_tracker_config`. The constructor throws `TrackerError` with the
  `missing_tracker_secret` code when no token resolves.
- **States:** GitHub issues only have `open` and `closed`. The adapter
  profile defaults are therefore active states `["open"]` and terminal
  states `["closed"]`. Requested states are matched case-insensitively;
  `open`/`closed` map to the GitHub `state` query parameter and any other
  state name is ignored (no request is made if nothing maps).
- **Scope & pagination (issues):** for each mapped state, for each
  repository, `GET /repos/{owner}/{repo}/issues?state=<state>&per_page=100&sort=created&direction=asc`,
  following `Link: rel="next"` pagination up to 20 pages per
  repo/state; exceeding the cap throws `tracker_pagination`. Pull requests
  (items with a `pull_request` key) are filtered out.
- **Scope (discovery mode):** when `repositories` is empty,
  `GET /user/repos?affiliation=owner,collaborator,organization_member&per_page=100`
  is paginated via `Link` headers, capped at 1000 repositories, and cached
  for 5 minutes (clock injectable via the `now` option).
- **Single-issue refresh:** `fetchIssuesByIds` parses each opaque id
  (`owner/repo#number`, matching `nativeRef`) and calls
  `GET /repos/{owner}/{repo}/issues/{number}`. `404`/`410` responses omit
  the id; other errors throw. Duplicate ids are de-duplicated before any
  request.
- **Identity mapping:** `id` and `identifier` are both
  `` `${owner}/${repo}#${number}` ``; `nativeRef` is
  `{ owner, repo, number }`.
- **Normalization:**
  - `description` is the issue `body` or `null`; `url` is `html_url`;
    `assigneeId` is `assignee.login` or `null`; `createdAt`/`updatedAt` pass
    through the RFC 3339 `created_at`/`updated_at` strings or `null`.
  - `state` preserves the provider spelling (`open`/`closed`).
  - `labels` are trimmed, lowercased, de-duplicated, and blank labels are
    dropped (both `{ name }` objects and plain strings are accepted).
  - `priority` comes from a `p1`–`p4` or `priority:p1`–`priority:p4` label
    (case-insensitive) mapped to `1`–`4`, otherwise `null`.
  - `branchName` is always `null` and `blockedBy` is always `[]` (GitHub's
    issues API exposes neither reliably).
  - `dispatchable` is `false` when the normalized labels include `blocked`,
    otherwise `true`.
  - Records missing a valid `number`, `title`, or `state` are malformed:
    state-list fetches skip and log them, while `fetchIssuesByIds` throws
    `tracker_response` instead of silently omitting a requested issue.
- **Requests:** every request sends `Authorization: Bearer <token>`,
  `Accept: application/vnd.github+json`,
  `X-GitHub-Api-Version: 2022-11-28`, and
  `User-Agent: ember-symphony-live`.
- **Error mapping** (`TrackerError.code`, with HTTP `status` included where
  applicable):
  - transport failure → `tracker_request`
  - non-success response (including 401 and list 404) → `tracker_status`
  - 403/429 with `x-ratelimit-remaining: 0` or a `retry-after` header →
    `tracker_rate_limited`
  - invalid JSON or semantically invalid payload → `tracker_response`
  - pagination cap exceeded → `tracker_pagination`
  - missing token → `missing_tracker_secret`;
    invalid provider config → `invalid_tracker_config`
- **Agent tools:** none.
