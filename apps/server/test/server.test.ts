import { afterEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { createHttpServer, type ServerConfig } from '../src/server.js';
import { MemorySessionStore } from '../src/db.js';
import { sha256Hex, type FetchImpl } from '../src/auth.js';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// --- fakes ------------------------------------------------------------------

let githubUser = { id: 42, login: 'alice' };

const fakeFetchImpl: FetchImpl = async (input) => {
  const url = String(input);
  if (url === 'https://github.com/login/oauth/access_token') {
    return Response.json({ access_token: 'test-access-token' });
  }
  if (url === 'https://api.github.com/user') {
    return Response.json(githubUser);
  }
  return new Response('unexpected url', { status: 500 });
};

function fakeOrchestrator() {
  return {
    snapshot: () => ({
      running: [
        {
          issueId: 'issue-1',
          identifier: 'MT-1',
          title: 'First issue',
          state: 'In Progress',
          url: 'https://github.com/owner/repo/issues/1',
          sessionId: 'thread-1-turn-1',
          threadId: 'thread-1',
          turnId: 'turn-1',
          turnCount: 2,
          startedAt: '2026-01-01T00:00:00.000Z',
          lastEventAt: '2026-01-01T00:05:00.000Z',
          workspacePath: '/tmp/workspaces/MT-1',
        },
      ],
      retrying: [
        {
          issueId: 'issue-2',
          identifier: 'MT-2',
          attempt: 3,
          dueAt: new Date(Date.now() + 60_000).toISOString(),
          error: 'no available orchestrator slots',
        },
      ],
      totals: { inputTokens: 100, outputTokens: 50, totalTokens: 150, secondsRunning: 12.5 },
      rateLimits: null,
      lastTickAt: '2026-01-01T00:06:00.000Z',
    }),
    requestPoll: () => ({ queued: true, coalesced: true }),
  };
}

const baseConfig: ServerConfig = {
  clientId: 'test-client-id',
  clientSecret: 'test-client-secret',
  allowedLogins: new Set(['alice']),
  allowedUserIds: new Set<string>(),
  secureCookies: false,
  webDistDir: null,
};

// --- harness ----------------------------------------------------------------

let server: Server | null = null;
let baseUrl = '';

async function startApp(overrides: Partial<ServerConfig> = {}): Promise<MemorySessionStore> {
  const store = new MemorySessionStore();
  server = createHttpServer({
    orchestrator: fakeOrchestrator(),
    store,
    config: { ...baseConfig, ...overrides },
    fetchImpl: fakeFetchImpl,
  });
  await new Promise<void>((resolveListen) => {
    server?.listen(0, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  if (typeof address !== 'object' || address === null) {
    throw new Error('test server has no address');
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
  return store;
}

afterEach(async () => {
  githubUser = { id: 42, login: 'alice' };
  if (server) {
    const current: Server = server;
    server = null;
    current.closeAllConnections();
    await new Promise<void>((resolveClose) => current.close(() => resolveClose()));
  }
});

function setCookiesOf(response: Response): string[] {
  const getter = (response.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (getter) {
    return getter.call(response.headers);
  }
  const combined = response.headers.get('set-cookie');
  return combined ? combined.split(/, (?=[^ ]{1,}=)/) : [];
}

function cookieValueOf(setCookies: string[], name: string): string {
  for (const cookie of setCookies) {
    const pair = cookie.split(';')[0] ?? '';
    const index = pair.indexOf('=');
    if (pair.slice(0, index).trim() === name) {
      return decodeURIComponent(pair.slice(index + 1).trim());
    }
  }
  throw new Error(`cookie ${name} not found in ${JSON.stringify(setCookies)}`);
}

async function jsonBody(response: Response): Promise<Record<string, any>> {
  return (await response.json()) as Record<string, any>;
}

async function loginCookies(): Promise<{ state: string; cookieHeader: string }> {
  const response = await fetch(`${baseUrl}/auth/login`, { redirect: 'manual' });
  expect(response.status).toBe(302);
  const location = response.headers.get('location') ?? '';
  const cookies = setCookiesOf(response);
  return {
    state: new URL(location).searchParams.get('state') ?? '',
    cookieHeader: [
      `oauth_state=${cookieValueOf(cookies, 'oauth_state')}`,
      `oauth_verifier=${cookieValueOf(cookies, 'oauth_verifier')}`,
    ].join('; '),
  };
}

async function loginAsAlice(): Promise<string> {
  const { state, cookieHeader } = await loginCookies();
  const callback = await fetch(`${baseUrl}/auth/callback?code=test-code&state=${state}`, {
    headers: { Cookie: cookieHeader },
    redirect: 'manual',
  });
  expect(callback.status).toBe(302);
  const sid = cookieValueOf(setCookiesOf(callback), 'sid');
  return `sid=${sid}`;
}

// --- tests ------------------------------------------------------------------

describe('healthz', () => {
  it('responds ok without auth', async () => {
    await startApp();
    const response = await fetch(`${baseUrl}/healthz`);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: 'ok' });
  });

  it('rejects other methods with 405', async () => {
    await startApp();
    const response = await fetch(`${baseUrl}/healthz`, { method: 'POST' });
    expect(response.status).toBe(405);
    const body = await jsonBody(response);
    expect(body.error.code).toBe('method_not_allowed');
  });
});

describe('auth gating', () => {
  it('returns 401 envelope for unauthenticated /api/v1/state', async () => {
    await startApp();
    const response = await fetch(`${baseUrl}/api/v1/state`);
    expect(response.status).toBe(401);
    const body = await jsonBody(response);
    expect(body.error.code).toBe('unauthorized');
    expect(typeof body.error.message).toBe('string');
  });

  it('redirects unauthenticated / to /auth/login', async () => {
    await startApp();
    const response = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/auth/login');
  });
});

describe('oauth login', () => {
  it('redirects to GitHub with client_id, state and PKCE challenge', async () => {
    await startApp();
    const response = await fetch(`${baseUrl}/auth/login`, { redirect: 'manual' });
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.origin + location.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe('test-client-id');
    expect(location.searchParams.get('state')).toBeTruthy();
    expect(location.searchParams.get('code_challenge')).toBeTruthy();
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('redirect_uri')).toBe(`${baseUrl}/auth/callback`);

    const cookies = setCookiesOf(response);
    const stateCookie = cookies.find((c) => c.startsWith('oauth_state=')) ?? '';
    expect(stateCookie).toContain('HttpOnly');
    expect(stateCookie).toContain('SameSite=Lax');
    expect(stateCookie).toContain('Max-Age=600');
    expect(cookieValueOf(cookies, 'oauth_verifier')).toBeTruthy();
  });

  it('returns 503 oauth_not_configured when credentials are missing', async () => {
    await startApp({ clientId: '', clientSecret: '' });
    const response = await fetch(`${baseUrl}/auth/login`, { redirect: 'manual' });
    expect(response.status).toBe(503);
    const body = await jsonBody(response);
    expect(body.error.code).toBe('oauth_not_configured');
  });
});

describe('oauth callback', () => {
  it('rejects a mismatched state with 400', async () => {
    await startApp();
    const { cookieHeader } = await loginCookies();
    const response = await fetch(`${baseUrl}/auth/callback?code=x&state=forged-state`, {
      headers: { Cookie: cookieHeader },
      redirect: 'manual',
    });
    expect(response.status).toBe(400);
    const body = await jsonBody(response);
    expect(body.error.code).toBe('invalid_state');
  });

  it('rejects a non-allowlisted user with 403', async () => {
    await startApp();
    githubUser = { id: 99, login: 'mallory' };
    const { state, cookieHeader } = await loginCookies();
    const response = await fetch(`${baseUrl}/auth/callback?code=x&state=${state}`, {
      headers: { Cookie: cookieHeader },
      redirect: 'manual',
    });
    expect(response.status).toBe(403);
    const body = await jsonBody(response);
    expect(body.error.code).toBe('forbidden');
  });

  it('logs an allowed user in, sets the sid cookie, and serves state', async () => {
    const store = await startApp();
    const { state, cookieHeader } = await loginCookies();
    const callback = await fetch(`${baseUrl}/auth/callback?code=x&state=${state}`, {
      headers: { Cookie: cookieHeader },
      redirect: 'manual',
    });
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/');

    const cookies = setCookiesOf(callback);
    const sidCookie = cookies.find((c) => c.startsWith('sid=')) ?? '';
    expect(sidCookie).toContain('HttpOnly');
    expect(sidCookie).toContain('SameSite=Lax');
    expect(sidCookie).toContain('Max-Age=43200');
    const sid = cookieValueOf(cookies, 'sid');

    // The raw token is never stored; only its sha256 is.
    expect(await store.getSession(sid)).toBeNull();
    expect(await store.getSession(sha256Hex(sid))).not.toBeNull();

    const response = await fetch(`${baseUrl}/api/v1/state`, { headers: { Cookie: `sid=${sid}` } });
    expect(response.status).toBe(200);
    const body = await jsonBody(response);
    expect(body.running).toHaveLength(1);
    expect(body.running[0]).toMatchObject({
      issue_id: 'issue-1',
      identifier: 'MT-1',
      title: 'First issue',
      state: 'In Progress',
      session_id: 'thread-1-turn-1',
      thread_id: 'thread-1',
      turn_id: 'turn-1',
      turn_count: 2,
      started_at: '2026-01-01T00:00:00.000Z',
      last_codex_event_at: '2026-01-01T00:05:00.000Z',
      workspace_path: '/tmp/workspaces/MT-1',
    });
    expect(body.retrying).toHaveLength(1);
    expect(body.retrying[0]).toMatchObject({
      issue_id: 'issue-2',
      identifier: 'MT-2',
      attempt: 3,
      error: 'no available orchestrator slots',
    });
    expect(typeof body.retrying[0].due_in_ms).toBe('number');
    expect(body.retrying[0].due_in_ms).toBeGreaterThan(0);
    expect(body.codex_totals).toEqual({
      input_tokens: 100,
      output_tokens: 50,
      total_tokens: 150,
      seconds_running: 12.5,
    });
    expect(body.rate_limits).toBeNull();
    expect(body.config_error).toBeNull();
    expect(body.last_tick_at).toBe('2026-01-01T00:06:00.000Z');
  });
});

describe('api', () => {
  it('passes refresh coalescing through with 202', async () => {
    await startApp();
    const cookie = await loginAsAlice();
    const response = await fetch(`${baseUrl}/api/v1/refresh`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(response.status).toBe(202);
    const body = await jsonBody(response);
    expect(body.queued).toBe(true);
    expect(body.coalesced).toBe(true);
    expect(body.operations).toEqual(['poll', 'reconcile']);
    expect(typeof body.requested_at).toBe('string');
  });

  it('returns 404 envelope for an unknown identifier', async () => {
    await startApp();
    const cookie = await loginAsAlice();
    const response = await fetch(`${baseUrl}/api/v1/NOPE-404`, { headers: { Cookie: cookie } });
    expect(response.status).toBe(404);
    const body = await jsonBody(response);
    expect(body.error.code).toBe('issue_not_found');
  });

  it('returns the running entry for a known identifier', async () => {
    await startApp();
    const cookie = await loginAsAlice();
    const response = await fetch(`${baseUrl}/api/v1/MT-1`, { headers: { Cookie: cookie } });
    expect(response.status).toBe(200);
    const body = await jsonBody(response);
    expect(body.status).toBe('running');
    expect(body.identifier).toBe('MT-1');
    expect(body.session_id).toBe('thread-1-turn-1');
  });
});

describe('logout', () => {
  it('clears the session and cookie', async () => {
    await startApp();
    const cookie = await loginAsAlice();

    const before = await fetch(`${baseUrl}/api/v1/state`, { headers: { Cookie: cookie } });
    expect(before.status).toBe(200);

    const logout = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
      redirect: 'manual',
    });
    expect(logout.status).toBe(302);
    expect(logout.headers.get('location')).toBe('/auth/login');
    const sidCookie = setCookiesOf(logout).find((c) => c.startsWith('sid=')) ?? '';
    expect(sidCookie).toContain('Max-Age=0');

    const after = await fetch(`${baseUrl}/api/v1/state`, { headers: { Cookie: cookie } });
    expect(after.status).toBe(401);
  });
});

describe('static assets', () => {
  it('serves Vite assets from <dist>/assets/ and index.html with no-cache', async () => {
    const dist = await mkdtemp(path.join(tmpdir(), 'symphony-webdist-'));
    await mkdir(path.join(dist, 'assets'));
    await writeFile(path.join(dist, 'index.html'), '<html><body>app</body></html>');
    await writeFile(path.join(dist, 'assets', 'index-abc123.js'), 'console.log(1)');
    await startApp({ webDistDir: dist });
    const cookie = await loginAsAlice();

    const js = await fetch(`${baseUrl}/assets/index-abc123.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toContain('javascript');
    expect(js.headers.get('cache-control')).toContain('immutable');
    expect(await js.text()).toBe('console.log(1)');

    const root = await fetch(`${baseUrl}/`, { headers: { Cookie: cookie } });
    expect(root.status).toBe(200);
    expect(root.headers.get('cache-control')).toBe('no-cache');
    expect(await root.text()).toContain('<body>app</body>');

    const missing = await fetch(`${baseUrl}/assets/nope.js`);
    expect(missing.status).toBe(404);
  });

  it('serves index.html with no-cache for authenticated SPA deep links', async () => {
    const dist = await mkdtemp(path.join(tmpdir(), 'symphony-webdist-'));
    await writeFile(path.join(dist, 'index.html'), '<html><body>app</body></html>');
    await startApp({ webDistDir: dist });
    const cookie = await loginAsAlice();

    for (const route of ['/runs', '/runs/MT-1', '/runs/MT-1.2', '/runs/MT-1.2/', '/insights']) {
      const response = await fetch(`${baseUrl}${route}`, { headers: { Cookie: cookie } });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(response.headers.get('cache-control')).toBe('no-cache');
      expect(await response.text()).toContain('<body>app</body>');
    }
  });

  it('redirects unauthenticated SPA deep links to /auth/login', async () => {
    await startApp();
    for (const route of ['/runs', '/runs/MT-1.2']) {
      const response = await fetch(`${baseUrl}${route}`, { redirect: 'manual' });
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('/auth/login');
    }
  });

  it.each([
    '/favicon.ico', '/runs/nested/missing.js',
    '/api', '/api/unknown', '/auth', '/auth/unknown', '/assets', '/assets/unknown',
  ])('returns 404 JSON for %s', async (route) => {
    await startApp();
    const cookie = await loginAsAlice();
    const response = await fetch(`${baseUrl}${route}`, { headers: { Cookie: cookie } });
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = await jsonBody(response);
    expect(body.error.code).toBe('not_found');
  });
});
