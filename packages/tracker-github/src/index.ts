import { TrackerError } from "@symphony/core";
import type { Issue, TrackerAdapter } from "@symphony/core";

/**
 * GitHub tracker adapter (`tracker.kind: "github"`).
 *
 * Profile summary (see README.md for the full SPEC §11.2 profile):
 * - Provider keys: `repositories` (`string[]` of `"owner/repo"`; empty or
 *   missing selects discovery mode), `token` (already `$VAR`-expanded by
 *   core; falls back to `SYMPHONY_GITHUB_TOKEN`, then `GITHUB_TOKEN`), and
 *   `apiBaseUrl` (default `https://api.github.com`).
 * - GitHub issues only have `open` / `closed` states, so the adapter profile
 *   defaults are active `["open"]` and terminal `["closed"]`. Requested
 *   states are matched case-insensitively; anything else is ignored.
 * - Scope is the configured repositories, or — in discovery mode — the
 *   repositories returned by `GET /user/repos` for the authenticated user.
 */

export const GITHUB_TRACKER_KIND = "github";

export const DEFAULT_ACTIVE_STATES: readonly string[] = ["open"];
export const DEFAULT_TERMINAL_STATES: readonly string[] = ["closed"];

export const GITHUB_SECRET_ENVIRONMENT_NAMES: readonly string[] = [
  "SYMPHONY_GITHUB_TOKEN",
  "GITHUB_TOKEN",
];

const DEFAULT_API_BASE_URL = "https://api.github.com";
const MAX_PAGES = 20;
const DISCOVERY_CACHE_MS = 5 * 60 * 1000;
const DISCOVERY_MAX_REPOS = 1000;
const DISCOVERY_MAX_PAGES = 100;

export interface GitHubTrackerLogger {
  warn: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
}

export interface GitHubTrackerAdapterOptions {
  provider: Record<string, unknown>;
  env: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: GitHubTrackerLogger;
  /** Injectable clock (ms since epoch) for the discovery cache. */
  now?: () => number;
  /** Alias for `now`. */
  nowImpl?: () => number;
}

interface RepoRef {
  owner: string;
  repo: string;
  fullName: string;
}

type NormalizeResult =
  | { ok: true; issue: Issue }
  | { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonBlankString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function parseRepoRef(fullName: string): RepoRef | null {
  const trimmed = fullName.trim();
  const slash = trimmed.indexOf("/");
  if (slash <= 0 || slash !== trimmed.lastIndexOf("/") || slash === trimmed.length - 1) {
    return null;
  }
  const owner = trimmed.slice(0, slash);
  const repo = trimmed.slice(slash + 1);
  if (/\s/.test(owner) || /\s/.test(repo)) {
    return null;
  }
  return { owner, repo, fullName: `${owner}/${repo}` };
}

/** Parses an issue id of the form `owner/repo#number` (the `nativeRef` shape). */
function parseIssueId(id: string): { repoRef: RepoRef; number: number } | null {
  const match = /^([^/\s#]+)\/([^/\s#]+)#(\d+)$/.exec(id.trim());
  if (match === null) {
    return null;
  }
  const owner = match[1] as string;
  const repo = match[2] as string;
  const number = Number(match[3]);
  if (!Number.isSafeInteger(number) || number <= 0) {
    return null;
  }
  return { repoRef: { owner, repo, fullName: `${owner}/${repo}` }, number };
}

function resolveToken(
  provider: Record<string, unknown>,
  env: Record<string, string | undefined>,
): string | null {
  const fromProvider = nonBlankString(provider["token"]);
  if (fromProvider !== null) {
    return fromProvider.trim();
  }
  for (const name of GITHUB_SECRET_ENVIRONMENT_NAMES) {
    const fromEnv = nonBlankString(env[name]);
    if (fromEnv !== null) {
      return fromEnv.trim();
    }
  }
  return null;
}

function validateProviderConfig(
  provider: Record<string, unknown>,
  env: Record<string, string | undefined>,
): string[] {
  const errors: string[] = [];

  if (resolveToken(provider, env) === null) {
    errors.push(
      "missing_tracker_secret: a GitHub token is required " +
        "(provider.token or the SYMPHONY_GITHUB_TOKEN environment variable)",
    );
  }

  const repositories = provider["repositories"];
  if (repositories !== undefined) {
    if (!Array.isArray(repositories)) {
      errors.push(
        'invalid_tracker_config: provider.repositories must be an array of "owner/repo" strings',
      );
    } else {
      for (const entry of repositories) {
        if (typeof entry !== "string" || parseRepoRef(entry) === null) {
          errors.push(
            `invalid_tracker_config: provider.repositories entry ${JSON.stringify(entry)} is not an "owner/repo" string`,
          );
        }
      }
    }
  }

  const apiBaseUrl = provider["apiBaseUrl"];
  if (apiBaseUrl !== undefined && nonBlankString(apiBaseUrl) === null) {
    errors.push(
      "invalid_tracker_config: provider.apiBaseUrl must be a non-empty string",
    );
  }

  return errors;
}

function getHeader(headers: unknown, name: string): string | null {
  if (headers === null || typeof headers !== "object") {
    return null;
  }
  const candidate = headers as { get?: unknown };
  if (typeof candidate.get === "function") {
    const get = candidate.get as (headerName: string) => string | null;
    try {
      const value = get.call(headers, name);
      if (value !== null && value !== undefined) {
        return value;
      }
      const lowered = get.call(headers, name.toLowerCase());
      if (lowered !== null && lowered !== undefined) {
        return lowered;
      }
    } catch {
      // Fall through to plain-object lookup.
    }
  }
  const record = headers as Record<string, unknown>;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() === wanted) {
      const value = record[key];
      return typeof value === "string" ? value : null;
    }
  }
  return null;
}

function parseNextLink(linkHeader: string | null): string | null {
  if (linkHeader === null || linkHeader.trim().length === 0) {
    return null;
  }
  const pattern = /<([^>]+)>\s*;\s*rel="([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(linkHeader)) !== null) {
    if (match[2] === "next") {
      return match[1] as string;
    }
  }
  return null;
}

function statusError(status: number, headers: unknown, url: string): TrackerError {
  const isRateLimited =
    (status === 403 || status === 429) &&
    (getHeader(headers, "x-ratelimit-remaining")?.trim() === "0" ||
      (getHeader(headers, "retry-after")?.trim() ?? "").length > 0);
  if (isRateLimited) {
    return new TrackerError(
      "tracker_rate_limited",
      `GitHub API rate limit exceeded (status ${status}) for ${url}`,
      status,
    );
  }
  return new TrackerError(
    "tracker_status",
    `GitHub API request failed with status ${status} for ${url}`,
    status,
  );
}

function normalizeLabels(rawLabels: unknown): string[] {
  if (!Array.isArray(rawLabels)) {
    return [];
  }
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const entry of rawLabels) {
    let name: unknown = entry;
    if (isRecord(entry)) {
      name = entry["name"];
    }
    if (typeof name !== "string") {
      continue;
    }
    const normalized = name.trim().toLowerCase();
    if (normalized.length === 0 || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    labels.push(normalized);
  }
  return labels;
}

function priorityFromLabels(labels: string[]): number | null {
  for (const label of labels) {
    const match = /^(?:priority:)?p([1-4])$/.exec(label);
    if (match !== null) {
      return Number(match[1]);
    }
  }
  return null;
}

function normalizeIssue(
  raw: unknown,
  repoRef: RepoRef,
): NormalizeResult {
  if (!isRecord(raw)) {
    return { ok: false, reason: "issue payload is not an object" };
  }
  const number = raw["number"];
  if (typeof number !== "number" || !Number.isInteger(number) || number <= 0) {
    return { ok: false, reason: "issue payload is missing a valid number" };
  }
  const title = raw["title"];
  if (nonBlankString(title) === null) {
    return { ok: false, reason: "issue payload is missing a valid title" };
  }
  const state = raw["state"];
  if (nonBlankString(state) === null) {
    return { ok: false, reason: "issue payload is missing a valid state" };
  }

  const labels = normalizeLabels(raw["labels"]);
  const body = raw["body"];
  const htmlUrl = raw["html_url"];
  const assignee = raw["assignee"];
  const assigneeLogin = isRecord(assignee) ? assignee["login"] : null;
  const createdAt = raw["created_at"];
  const updatedAt = raw["updated_at"];
  const identifier = `${repoRef.fullName}#${number}`;

  return {
    ok: true,
    issue: {
      id: identifier,
      identifier,
      title: title as string,
      description: typeof body === "string" ? body : null,
      priority: priorityFromLabels(labels),
      state: state as string,
      branchName: null,
      url: nonBlankString(htmlUrl),
      assigneeId: nonBlankString(assigneeLogin),
      labels,
      blockedBy: [],
      dispatchable: !labels.includes("blocked"),
      nativeRef: {
        owner: repoRef.owner,
        repo: repoRef.repo,
        number,
      },
      createdAt: typeof createdAt === "string" ? createdAt : null,
      updatedAt: typeof updatedAt === "string" ? updatedAt : null,
    },
  };
}

const noopLogger: GitHubTrackerLogger = {
  warn: () => undefined,
  info: () => undefined,
};

export class GitHubTrackerAdapter implements TrackerAdapter {
  static readonly kind = GITHUB_TRACKER_KIND;
  static readonly defaultActiveStates = DEFAULT_ACTIVE_STATES;
  static readonly defaultTerminalStates = DEFAULT_TERMINAL_STATES;
  static readonly secretEnvironmentNames = GITHUB_SECRET_ENVIRONMENT_NAMES;

  readonly secretEnvironmentNames: string[] = [...GITHUB_SECRET_ENVIRONMENT_NAMES];

  private readonly provider: Record<string, unknown>;
  private readonly env: Record<string, string | undefined>;
  private readonly token: string;
  private readonly explicitRepositories: RepoRef[];
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: GitHubTrackerLogger;
  private readonly now: () => number;
  private discoveryCache: { repos: RepoRef[]; fetchedAt: number } | null = null;

  constructor(opts: GitHubTrackerAdapterOptions) {
    const provider = opts.provider ?? {};
    const env = opts.env ?? {};
    this.provider = provider;
    this.env = env;

    const errors = validateProviderConfig(provider, env);
    const missingSecret = errors.find((error) =>
      error.startsWith("missing_tracker_secret"),
    );
    if (missingSecret !== undefined) {
      throw new TrackerError("missing_tracker_secret", missingSecret);
    }
    if (errors.length > 0) {
      throw new TrackerError("invalid_tracker_config", errors.join("; "));
    }

    const token = resolveToken(provider, env);
    if (token === null) {
      // Unreachable given validateProviderConfig above; kept as a guard.
      throw new TrackerError(
        "missing_tracker_secret",
        "missing_tracker_secret: a GitHub token is required",
      );
    }
    this.token = token;

    const repositories = provider["repositories"];
    this.explicitRepositories = [];
    if (Array.isArray(repositories)) {
      const seen = new Set<string>();
      for (const entry of repositories) {
        if (typeof entry !== "string") {
          continue;
        }
        const repoRef = parseRepoRef(entry);
        if (repoRef === null || seen.has(repoRef.fullName)) {
          continue;
        }
        seen.add(repoRef.fullName);
        this.explicitRepositories.push(repoRef);
      }
    }

    const apiBaseUrl = nonBlankString(provider["apiBaseUrl"]);
    this.apiBaseUrl = (apiBaseUrl ?? DEFAULT_API_BASE_URL).replace(/\/+$/, "");

    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.logger = opts.logger ?? noopLogger;
    this.now = opts.now ?? opts.nowImpl ?? (() => Date.now());
  }

  /**
   * Validates a provider config without constructing an adapter.
   * Returns a list of human-readable problems (empty when valid); a missing
   * token is reported with the `missing_tracker_secret` code prefix.
   */
  static validateProvider(
    provider: Record<string, unknown>,
    env: Record<string, string | undefined> = {},
  ): string[] {
    return validateProviderConfig(provider, env);
  }

  /** Instance form required by `TrackerAdapter`; validates the given config. */
  validateProvider(
    provider: Record<string, unknown>,
    env: Record<string, string | undefined>,
  ): string[] {
    return validateProviderConfig(provider, env);
  }

  /** Validates this adapter's own provider/env configuration. */
  validate(): string[] {
    return validateProviderConfig(this.provider, this.env);
  }

  async fetchIssuesByStates(states: string[]): Promise<Issue[]> {
    if (states.length === 0) {
      return [];
    }

    // GitHub issues only have `open` / `closed`; other states are ignored.
    const mappedStates: string[] = [];
    for (const state of states) {
      const normalized = state.trim().toLowerCase();
      if (
        (normalized === "open" || normalized === "closed") &&
        !mappedStates.includes(normalized)
      ) {
        mappedStates.push(normalized);
      }
    }
    if (mappedStates.length === 0) {
      return [];
    }

    const repos =
      this.explicitRepositories.length > 0
        ? this.explicitRepositories
        : await this.discoverRepositories();

    const issues: Issue[] = [];
    let firstError: unknown = null;
    let succeededRepos = 0;
    for (const state of mappedStates) {
      for (const repoRef of repos) {
        try {
          const firstPage =
            `${this.apiBaseUrl}/repos/${encodeURIComponent(repoRef.owner)}/` +
            `${encodeURIComponent(repoRef.repo)}/issues?state=${state}` +
            `&per_page=100&sort=created&direction=asc`;
          let url: string | null = firstPage;
          let page = 0;
          while (url !== null) {
            page += 1;
            const { data, headers } = await this.getJson(url);
            if (!Array.isArray(data)) {
              throw new TrackerError(
                "tracker_response",
                `GitHub issues list response is not an array for ${url}`,
              );
            }
            for (const item of data) {
              if (isRecord(item) && "pull_request" in item) {
                continue;
              }
              const normalized = normalizeIssue(item, repoRef);
              if (!normalized.ok) {
                this.logger.warn(
                  `Skipping malformed GitHub issue in ${repoRef.fullName}: ${normalized.reason}`,
                );
                continue;
              }
              issues.push(normalized.issue);
            }
            const next = parseNextLink(getHeader(headers, "link"));
            if (next !== null && page >= MAX_PAGES) {
              throw new TrackerError(
                "tracker_pagination",
                `GitHub issues pagination exceeded ${MAX_PAGES} pages for ${firstPage}`,
              );
            }
            url = next;
          }
          succeededRepos += 1;
        } catch (err) {
          // Per-repo isolation (discovery mode spans every accessible repo):
          // a repo with issues disabled, no access, or a transient failure
          // must not block candidate fetch for all other repos. The error is
          // rethrown below only when every repo failed.
          if (firstError === null) {
            firstError = err;
          }
          this.logger.warn(
            `Skipping repo ${repoRef.fullName} in fetchIssuesByStates: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
    }
    if (succeededRepos === 0 && firstError !== null) {
      throw firstError;
    }
    return issues;
  }

  async fetchIssuesByIds(ids: string[]): Promise<Issue[]> {
    if (ids.length === 0) {
      return [];
    }

    const uniqueIds = [...new Set(ids)];
    const issues: Issue[] = [];
    for (const id of uniqueIds) {
      const parsed = parseIssueId(id);
      if (parsed === null) {
        this.logger.warn(`Skipping unparseable GitHub issue id: ${id}`);
        continue;
      }
      const url =
        `${this.apiBaseUrl}/repos/${encodeURIComponent(parsed.repoRef.owner)}/` +
        `${encodeURIComponent(parsed.repoRef.repo)}/issues/${parsed.number}`;
      const response = await this.fetchRaw(url);
      const status = response.status;
      if (status === 404 || status === 410) {
        continue;
      }
      if (!isOk(response)) {
        throw statusError(status, response.headers, url);
      }
      const data = await this.parseJson(response, url);
      if (isRecord(data) && "pull_request" in data) {
        continue;
      }
      const normalized = normalizeIssue(data, parsed.repoRef);
      if (!normalized.ok) {
        throw new TrackerError(
          "tracker_response",
          `Malformed GitHub issue payload for ${id}: ${normalized.reason}`,
          status,
        );
      }
      issues.push(normalized.issue);
    }
    return issues;
  }

  private async discoverRepositories(): Promise<RepoRef[]> {
    if (
      this.discoveryCache !== null &&
      this.now() - this.discoveryCache.fetchedAt < DISCOVERY_CACHE_MS
    ) {
      return this.discoveryCache.repos;
    }

    const repos: RepoRef[] = [];
    const seen = new Set<string>();
    let url: string | null =
      `${this.apiBaseUrl}/user/repos?affiliation=owner,collaborator,organization_member` +
      `&per_page=100`;
    let page = 0;
    while (url !== null && repos.length < DISCOVERY_MAX_REPOS) {
      page += 1;
      const { data, headers } = await this.getJson(url);
      if (!Array.isArray(data)) {
        throw new TrackerError(
          "tracker_response",
          `GitHub repository discovery response is not an array for ${url}`,
        );
      }
      for (const item of data) {
        if (!isRecord(item)) {
          continue;
        }
        const fullName = item["full_name"];
        if (typeof fullName !== "string") {
          continue;
        }
        const repoRef = parseRepoRef(fullName);
        if (repoRef === null || seen.has(repoRef.fullName)) {
          continue;
        }
        seen.add(repoRef.fullName);
        repos.push(repoRef);
        if (repos.length >= DISCOVERY_MAX_REPOS) {
          break;
        }
      }
      if (repos.length >= DISCOVERY_MAX_REPOS) {
        break;
      }
      const next = parseNextLink(getHeader(headers, "link"));
      if (next !== null && page >= DISCOVERY_MAX_PAGES) {
        throw new TrackerError(
          "tracker_pagination",
          `GitHub repository discovery pagination exceeded ${DISCOVERY_MAX_PAGES} pages`,
        );
      }
      url = next;
    }

    this.discoveryCache = { repos, fetchedAt: this.now() };
    return repos;
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ember-symphony-live",
    };
  }

  private async fetchRaw(url: string): Promise<Response> {
    try {
      return await this.fetchImpl(url, { method: "GET", headers: this.headers() });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new TrackerError(
        "tracker_request",
        `GitHub request failed for ${url}: ${message}`,
      );
    }
  }

  private async parseJson(response: Response, url: string): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new TrackerError(
        "tracker_response",
        `GitHub response is not valid JSON for ${url}`,
        response.status,
      );
    }
  }

  private async getJson(
    url: string,
  ): Promise<{ data: unknown; headers: unknown }> {
    const response = await this.fetchRaw(url);
    if (!isOk(response)) {
      throw statusError(response.status, response.headers, url);
    }
    const data = await this.parseJson(response, url);
    return { data, headers: response.headers };
  }
}

function isOk(response: Response): boolean {
  if (typeof response.ok === "boolean") {
    return response.ok;
  }
  return response.status >= 200 && response.status < 300;
}
