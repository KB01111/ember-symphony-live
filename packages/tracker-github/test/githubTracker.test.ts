import { TrackerError } from "@symphony/core";
import { describe, expect, it, vi } from "vitest";

import { GitHubTrackerAdapter } from "../src/index.js";

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

function issueFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: 1,
    title: "Fix the thing",
    state: "open",
    body: "Details",
    html_url: "https://github.com/octo/widget/issues/1",
    assignee: { login: "octocat" },
    labels: [{ name: " Bug " }, { name: "P1" }],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    ...overrides,
  };
}

function makeLogger() {
  return { warn: vi.fn(), info: vi.fn() };
}

function makeAdapter(
  fetchImpl: typeof fetch,
  overrides: {
    provider?: Record<string, unknown>;
    env?: Record<string, string | undefined>;
    logger?: { warn: (...args: unknown[]) => void; info: (...args: unknown[]) => void };
    now?: () => number;
  } = {},
): GitHubTrackerAdapter {
  return new GitHubTrackerAdapter({
    provider: overrides.provider ?? { token: "test-token", repositories: ["octo/widget"] },
    env: overrides.env ?? {},
    fetchImpl,
    logger: overrides.logger ?? makeLogger(),
    now: overrides.now,
  });
}

function errorCode(error: unknown): string | undefined {
  return error instanceof TrackerError ? error.code : undefined;
}

describe("GitHubTrackerAdapter.fetchIssuesByStates", () => {
  it("maps open issues, filters pull requests, normalizes labels and priority", async () => {
    const prFixture = issueFixture({
      number: 2,
      title: "A pull request",
      pull_request: { url: "https://api.github.com/repos/octo/widget/pulls/2" },
      html_url: "https://github.com/octo/widget/pull/2",
    });
    const secondFixture = issueFixture({
      number: 3,
      title: "Blocked work",
      body: null,
      assignee: null,
      html_url: "https://github.com/octo/widget/issues/3",
      labels: [{ name: "blocked" }, { name: "priority:p2" }],
    });
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse([issueFixture(), prFixture, secondFixture]),
    );
    const adapter = makeAdapter(fetchImpl);

    const issues = await adapter.fetchIssuesByStates(["open"]);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "https://api.github.com/repos/octo/widget/issues?state=open&per_page=100&sort=created&direction=asc",
    );
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-token");
    expect(headers.Accept).toBe("application/vnd.github+json");
    expect(headers["X-GitHub-Api-Version"]).toBe("2022-11-28");
    expect(headers["User-Agent"]).toBe("ember-symphony-live");

    expect(issues.map((issue) => issue.id)).toEqual([
      "octo/widget#1",
      "octo/widget#3",
    ]);
    const [first, second] = issues;
    expect(first?.identifier).toBe("octo/widget#1");
    expect(first?.nativeRef).toEqual({ owner: "octo", repo: "widget", number: 1 });
    expect(first?.title).toBe("Fix the thing");
    expect(first?.description).toBe("Details");
    expect(first?.state).toBe("open");
    expect(first?.labels).toEqual(["bug", "p1"]);
    expect(first?.priority).toBe(1);
    expect(first?.branchName).toBeNull();
    expect(first?.url).toBe("https://github.com/octo/widget/issues/1");
    expect(first?.assigneeId).toBe("octocat");
    expect(first?.dispatchable).toBe(true);
    expect(first?.blockedBy).toEqual([]);
    expect(first?.createdAt).toBe("2026-01-01T00:00:00Z");
    expect(first?.updatedAt).toBe("2026-01-02T00:00:00Z");

    expect(second?.priority).toBe(2);
    expect(second?.description).toBeNull();
    expect(second?.assigneeId).toBeNull();
    expect(second?.dispatchable).toBe(false);
  });

  it("isolates per-repo failures: partial results when one repo errors", async () => {
    const logger = makeLogger();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("/repos/octo/broken/")) {
        return jsonResponse({ message: "Issues are disabled" }, { status: 403 });
      }
      return jsonResponse([issueFixture()]);
    });
    const adapter = makeAdapter(fetchImpl, {
      provider: { token: "test-token", repositories: ["octo/broken", "octo/widget"] },
      logger,
    });

    const issues = await adapter.fetchIssuesByStates(["open"]);

    expect(issues.map((issue) => issue.id)).toEqual(["octo/widget#1"]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Skipping repo octo/broken"),
    );
  });

  it("rethrows when every repo fails", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ message: "boom" }, { status: 500 }),
    );
    const adapter = makeAdapter(fetchImpl, {
      provider: { token: "test-token", repositories: ["octo/broken", "octo/widget"] },
    });

    await expect(adapter.fetchIssuesByStates(["open"])).rejects.toMatchObject({
      code: "tracker_status",
    });
  });

  it("maps requested states case-insensitively and ignores unknown states", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse([issueFixture({ state: "closed" })]),
    );
    const adapter = makeAdapter(fetchImpl);

    const issues = await adapter.fetchIssuesByStates(["plan", "CLOSED", "closed"]);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(url).toContain("state=closed");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.state).toBe("closed");
  });

  it("returns [] without any HTTP request for empty or unmapped states", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse([]));
    const adapter = makeAdapter(fetchImpl);

    await expect(adapter.fetchIssuesByStates([])).resolves.toEqual([]);
    await expect(adapter.fetchIssuesByStates(["in-progress"])).resolves.toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("follows Link pagination across multiple pages", async () => {
    const nextUrl =
      "https://api.github.com/repos/octo/widget/issues?state=open&per_page=100&sort=created&direction=asc&page=2";
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("page=2")) {
        return jsonResponse([issueFixture({ number: 2, title: "Second page" })]);
      }
      return jsonResponse([issueFixture()], {
        headers: { Link: `<${nextUrl}>; rel="next", <${nextUrl}>; rel="last"` },
      });
    });
    const adapter = makeAdapter(fetchImpl);

    const issues = await adapter.fetchIssuesByStates(["open"]);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [, secondInit] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect((fetchImpl.mock.calls[1] as unknown as [string])[0]).toBe(nextUrl);
    expect((secondInit.headers as Record<string, string>).Authorization).toBe(
      "Bearer test-token",
    );
    expect(issues.map((issue) => issue.id)).toEqual([
      "octo/widget#1",
      "octo/widget#2",
    ]);
  });

  it("skips malformed records in list responses and logs a warning", async () => {
    const logger = makeLogger();
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse([
        { number: 9, state: "open" },
        issueFixture(),
      ]),
    );
    const adapter = makeAdapter(fetchImpl, { logger });

    const issues = await adapter.fetchIssuesByStates(["open"]);

    expect(issues.map((issue) => issue.id)).toEqual(["octo/widget#1"]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("uses token fallback from SYMPHONY_GITHUB_TOKEN env", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse([]));
    const adapter = makeAdapter(fetchImpl, {
      provider: { repositories: ["octo/widget"] },
      env: { SYMPHONY_GITHUB_TOKEN: "env-token" },
    });

    await adapter.fetchIssuesByStates(["open"]);

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer env-token",
    );
  });

  it("discovers repositories when none are configured and caches the result", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("/user/repos")) {
        return jsonResponse([{ full_name: "octo/widget" }, { full_name: "octo/other" }]);
      }
      return jsonResponse([]);
    });
    let nowMs = 1_000_000;
    const adapter = makeAdapter(fetchImpl, {
      provider: { token: "test-token" },
      now: () => nowMs,
    });

    await adapter.fetchIssuesByStates(["open"]);
    await adapter.fetchIssuesByStates(["open"]);

    const urls = fetchImpl.mock.calls.map((call) => String((call as unknown[])[0]));
    const discoveryCalls = urls.filter((url) => url.includes("/user/repos"));
    expect(discoveryCalls).toHaveLength(1);
    expect(discoveryCalls[0]).toContain(
      "affiliation=owner,collaborator,organization_member",
    );
    expect(urls.filter((url) => url.includes("/issues?"))).toHaveLength(4);

    nowMs += 6 * 60 * 1000;
    await adapter.fetchIssuesByStates(["open"]);
    const urlsAfterExpiry = fetchImpl.mock.calls.map((call) =>
      String((call as unknown[])[0]),
    );
    expect(urlsAfterExpiry.filter((url) => url.includes("/user/repos"))).toHaveLength(2);
  });
});

describe("GitHubTrackerAdapter.fetchIssuesByIds", () => {
  it("returns [] without any HTTP request for empty ids", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({}));
    const adapter = makeAdapter(fetchImpl);

    await expect(adapter.fetchIssuesByIds([])).resolves.toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("omits 404/410 ids, dedupes ids, and returns full snapshots", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/issues/1")) {
        return jsonResponse(issueFixture());
      }
      return jsonResponse({ message: "Not Found" }, { status: 404 });
    });
    const adapter = makeAdapter(fetchImpl);

    const issues = await adapter.fetchIssuesByIds([
      "octo/widget#1",
      "octo/widget#1",
      "octo/widget#404",
    ]);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.id).toBe("octo/widget#1");
    expect(issues[0]?.labels).toEqual(["bug", "p1"]);
  });

  it("throws tracker_response for a malformed single-issue payload", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ number: 5, state: "open" }),
    );
    const adapter = makeAdapter(fetchImpl);

    let caught: unknown;
    try {
      await adapter.fetchIssuesByIds(["octo/widget#5"]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TrackerError);
    expect(errorCode(caught)).toBe("tracker_response");
  });
});

describe("GitHubTrackerAdapter configuration and errors", () => {
  it("throws missing_tracker_secret when no token is available", () => {
    let caught: unknown;
    try {
      makeAdapter(vi.fn<typeof fetch>(), { provider: { repositories: ["octo/widget"] } });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TrackerError);
    expect(errorCode(caught)).toBe("missing_tracker_secret");
    expect((caught as TrackerError).category).toBe("missing_tracker_secret");
  });

  it("validates provider config via validateProvider", () => {
    const adapter = makeAdapter(vi.fn<typeof fetch>());
    expect(adapter.validateProvider({ repositories: ["octo/widget"] }, {}).join(" ")).toContain(
      "missing_tracker_secret",
    );
    expect(adapter.validate()).toEqual([]);
    expect(GitHubTrackerAdapter.validateProvider({ token: "tok" }, {})).toEqual([]);
    expect(adapter.secretEnvironmentNames).toEqual([
      "SYMPHONY_GITHUB_TOKEN",
      "GITHUB_TOKEN",
    ]);
  });

  it("maps rate-limited responses to tracker_rate_limited with status", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        { message: "API rate limit exceeded" },
        { status: 403, headers: { "x-ratelimit-remaining": "0" } },
      ),
    );
    const adapter = makeAdapter(fetchImpl);

    let caught: unknown;
    try {
      await adapter.fetchIssuesByStates(["open"]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TrackerError);
    expect(errorCode(caught)).toBe("tracker_rate_limited");
    expect((caught as TrackerError).status).toBe(403);
  });

  it("maps other non-success responses to tracker_status with status", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ message: "Server Error" }, { status: 500 }),
    );
    const adapter = makeAdapter(fetchImpl);

    await expect(adapter.fetchIssuesByStates(["open"])).rejects.toMatchObject({
      code: "tracker_status",
      status: 500,
    });
  });
});
