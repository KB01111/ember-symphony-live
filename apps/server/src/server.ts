import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import type { SessionStore } from './db.js';
import {
  buildAuthorizeUrl,
  createPkcePair,
  exchangeCode,
  fetchUser,
  generateState,
  isAllowed,
  sha256Hex,
  timingSafeStringEqual,
  type FetchImpl,
  type GitHubUser,
} from './auth.js';

/**
 * HTTP extension (SPEC §13.7): GitHub-OAuth-gated dashboard + JSON API.
 *
 * Framework decision: plain `node:http` (see README in this directory).
 * Context7's current Effect docs describe the v4 `@effect/platform` ->
 * `effect/http` migration, whose API differs from the v3
 * `@effect/platform` HttpServer/HttpApp surface; a small node:http handler
 * behind the Effect layer in main.ts avoids pinning this app to either
 * moving target and keeps the handler directly testable with fetch.
 */

export interface LoggerLike {
  debug?: (...args: unknown[]) => void;
  info?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  error?: (...args: unknown[]) => void;
}

/** Structural view of the orchestrator this app needs (see @symphony/orchestrator). */
export interface OrchestratorLike {
  snapshot(): unknown | Promise<unknown>;
  requestPoll(): { queued: boolean; coalesced: boolean } | Promise<{ queued: boolean; coalesced: boolean }>;
}

export interface ServerConfig {
  port?: number;
  clientId: string;
  clientSecret: string;
  allowedLogins: ReadonlySet<string> | readonly string[];
  allowedUserIds: ReadonlySet<string> | readonly string[];
  sessionSecret?: string;
  secureCookies: boolean;
  webDistDir: string | null;
  /** Canonical public origin (e.g. https://symphony.example.com). Wins over header derivation. */
  publicBaseUrl?: string | null;
}

export interface ServerDeps {
  orchestrator: OrchestratorLike;
  store: SessionStore;
  config: ServerConfig;
  logger?: LoggerLike;
  fetchImpl?: FetchImpl;
}

export type HttpHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

const SESSION_COOKIE = 'sid';
const STATE_COOKIE = 'oauth_state';
const VERIFIER_COOKIE = 'oauth_verifier';
const SESSION_MAX_AGE_SECONDS = 43_200; // 12h
const OAUTH_COOKIE_MAX_AGE_SECONDS = 600;

const FALLBACK_INDEX_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Symphony</title></head>
<body>
<h1>Symphony</h1>
<p>No web build found (WEB_DIST_DIR unset or missing). The JSON API is available under <code>/api/v1/</code>.</p>
</body>
</html>
`;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

// ---------------------------------------------------------------------------
// Snapshot -> §13.7.2 `GET /api/v1/state` shape.
//
// The orchestrator's internal snapshot uses its own field spellings
// (camelCase in the TS port, snake_case per the SPEC's logical model), so
// the transform accepts both. Extra snapshot fields (tokens per running
// entry, etc.) are deliberately not forwarded beyond the documented shape.
// ---------------------------------------------------------------------------

export interface StateRunningEntry {
  issue_id: string | null;
  identifier: string | null;
  title: string | null;
  state: string | null;
  url: string | null;
  session_id: string | null;
  thread_id: string | null;
  turn_id: string | null;
  turn_count: number;
  started_at: string | null;
  last_codex_event_at: string | null;
  workspace_path: string | null;
}

export interface StateRetryingEntry {
  issue_id: string | null;
  identifier: string | null;
  attempt: number;
  due_in_ms: number;
  error: string | null;
}

export interface StateResponse {
  generated_at: string;
  counts: { running: number; retrying: number };
  running: StateRunningEntry[];
  retrying: StateRetryingEntry[];
  codex_totals: {
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    seconds_running: number;
  };
  rate_limits: unknown;
  config_error: string | null;
  last_tick_at: string | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pick(record: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) {
      return record[key];
    }
  }
  return undefined;
}

function pickString(record: Record<string, unknown>, ...keys: string[]): string | null {
  const value = pick(record, ...keys);
  return value === undefined || value === null ? null : String(value);
}

function pickNumber(record: Record<string, unknown>, ...keys: string[]): number {
  const value = pick(record, ...keys);
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

function pickIso(record: Record<string, unknown>, ...keys: string[]): string | null {
  const value = pick(record, ...keys);
  if (value === undefined || value === null) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? new Date(value).toISOString() : null;
  }
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function entryList(container: Record<string, unknown>, ...keys: string[]): Record<string, unknown>[] {
  const value = pick(container, ...keys);
  if (Array.isArray(value)) {
    return value.map((entry) => asRecord(entry));
  }
  if (value instanceof Map) {
    return [...value.values()].map((entry) => asRecord(entry));
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).map((entry) => asRecord(entry));
  }
  return [];
}

function retryDueInMs(entry: Record<string, unknown>, now: Date): number {
  const direct = pick(entry, 'due_in_ms', 'dueInMs', 'due_in', 'delay_ms', 'delayMs');
  if (typeof direct === 'number' && Number.isFinite(direct)) {
    return Math.max(0, Math.round(direct));
  }
  const dueAtMs = pick(entry, 'due_at_ms', 'dueAtMs');
  if (typeof dueAtMs === 'number' && Number.isFinite(dueAtMs)) {
    // Epoch-ms due time: convert to a remaining duration. Monotonic-clock
    // values (SPEC §4.1.7) that are far in the past clamp to 0.
    const diff = dueAtMs - now.getTime();
    return diff > 0 && dueAtMs > 1_000_000_000_000 ? Math.round(diff) : 0;
  }
  const dueAt = pickIso(entry, 'due_at', 'dueAt');
  if (dueAt) {
    return Math.max(0, new Date(dueAt).getTime() - now.getTime());
  }
  return 0;
}

export function toStateResponse(snapshot: unknown, now: Date = new Date()): StateResponse {
  const root = asRecord(snapshot);

  const running = entryList(root, 'running').map((entry) => ({
    issue_id: pickString(entry, 'issue_id', 'issueId', 'id'),
    identifier: pickString(entry, 'identifier', 'issue_identifier', 'issueIdentifier'),
    title: pickString(entry, 'title'),
    state: pickString(entry, 'state'),
    url: pickString(entry, 'url', 'issue_url', 'issueUrl'),
    session_id: pickString(entry, 'session_id', 'sessionId'),
    thread_id: pickString(entry, 'thread_id', 'threadId'),
    turn_id: pickString(entry, 'turn_id', 'turnId'),
    turn_count: Math.round(pickNumber(entry, 'turn_count', 'turnCount')),
    started_at: pickIso(entry, 'started_at', 'startedAt'),
    last_codex_event_at: pickIso(
      entry,
      'last_codex_event_at',
      'lastCodexEventAt',
      'last_event_at',
      'lastEventAt',
      'last_codex_timestamp',
      'lastCodexTimestamp',
    ),
    workspace_path: pickString(entry, 'workspace_path', 'workspacePath'),
  }));

  const retrying = entryList(root, 'retrying', 'retryAttempts', 'retry_attempts', 'retries').map(
    (entry) => ({
      issue_id: pickString(entry, 'issue_id', 'issueId', 'id'),
      identifier: pickString(entry, 'identifier', 'issue_identifier', 'issueIdentifier'),
      attempt: Math.round(pickNumber(entry, 'attempt')),
      due_in_ms: retryDueInMs(entry, now),
      error: pickString(entry, 'error', 'lastError', 'last_error'),
    }),
  );

  const totals = asRecord(pick(root, 'codex_totals', 'codexTotals', 'totals'));
  const configError = pickString(root, 'config_error', 'configError', 'lastError', 'last_error');

  return {
    generated_at: now.toISOString(),
    counts: { running: running.length, retrying: retrying.length },
    running,
    retrying,
    codex_totals: {
      input_tokens: Math.round(pickNumber(totals, 'input_tokens', 'inputTokens')),
      output_tokens: Math.round(pickNumber(totals, 'output_tokens', 'outputTokens')),
      total_tokens: Math.round(pickNumber(totals, 'total_tokens', 'totalTokens')),
      seconds_running: pickNumber(totals, 'seconds_running', 'secondsRunning'),
    },
    rate_limits: pick(root, 'rate_limits', 'rateLimits', 'codex_rate_limits', 'codexRateLimits') ?? null,
    config_error: configError,
    last_tick_at: pickIso(root, 'last_tick_at', 'lastTickAt'),
  };
}

// ---------------------------------------------------------------------------
// HTTP plumbing helpers
// ---------------------------------------------------------------------------

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendError(res: ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { error: { code, message } });
}

function sendRedirect(res: ServerResponse, location: string, cookies: string[] = []): void {
  const headers: Record<string, string | string[]> = { Location: location, 'Content-Length': '0' };
  if (cookies.length > 0) {
    headers['Set-Cookie'] = cookies;
  }
  res.writeHead(302, headers);
  res.end();
}

function cookieValue(req: IncomingMessage, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) {
    return null;
  }
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) {
      continue;
    }
    if (part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return null;
}

function firstForwarded(value: string | string[] | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.split(',')[0]?.trim() || undefined;
}

function cfVisitorScheme(req: IncomingMessage): string | undefined {
  const raw = req.headers['cf-visitor'];
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(Array.isArray(raw) ? raw[0] : raw) as { scheme?: string };
    return parsed.scheme || undefined;
  } catch {
    return undefined;
  }
}

function requestOrigin(req: IncomingMessage, url: URL, publicBaseUrl?: string | null): string {
  if (publicBaseUrl) {
    return publicBaseUrl.replace(/\/+$/, '');
  }
  const proto =
    firstForwarded(req.headers['x-forwarded-proto']) ??
    cfVisitorScheme(req) ??
    ((req.socket as { encrypted?: boolean } | undefined)?.encrypted ? 'https' : 'http');
  const host = firstForwarded(req.headers['x-forwarded-host']) ?? req.headers.host ?? url.host;
  return `${proto}://${host}`;
}

class CookieJar {
  private readonly secure: boolean;

  constructor(secureCookies: boolean) {
    this.secure = secureCookies;
  }

  set(name: string, value: string, maxAgeSeconds: number): string {
    const parts = [
      `${name}=${encodeURIComponent(value)}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      `Max-Age=${maxAgeSeconds}`,
    ];
    if (this.secure) {
      parts.push('Secure');
    }
    return parts.join('; ');
  }

  clear(name: string): string {
    const parts = [
      `${name}=`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      'Max-Age=0',
      'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    ];
    if (this.secure) {
      parts.push('Secure');
    }
    return parts.join('; ');
  }
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function createHttpApp(deps: ServerDeps): HttpHandler {
  const { orchestrator, store, config } = deps;
  const logger: Required<Pick<LoggerLike, 'warn' | 'error'>> & LoggerLike = {
    warn: deps.logger?.warn?.bind(deps.logger) ?? ((...args: unknown[]) => console.warn(...args)),
    error: deps.logger?.error?.bind(deps.logger) ?? ((...args: unknown[]) => console.error(...args)),
    debug: deps.logger?.debug?.bind(deps.logger),
    info: deps.logger?.info?.bind(deps.logger),
  };
  const fetchImpl: FetchImpl = deps.fetchImpl ?? fetch;
  const cookies = new CookieJar(config.secureCookies);

  async function sessionUserId(req: IncomingMessage): Promise<number | null> {
    const sid = cookieValue(req, SESSION_COOKIE);
    if (!sid) {
      return null;
    }
    const record = await store.getSession(sha256Hex(sid));
    if (!record) {
      return null;
    }
    if (record.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    return record.userId;
  }

  async function requireAuth(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    if ((await sessionUserId(req)) === null) {
      sendError(res, 401, 'unauthorized', 'authentication required');
      return false;
    }
    return true;
  }

  function methodNotAllowed(res: ServerResponse, allowed: string): void {
    res.setHeader('Allow', allowed);
    sendError(res, 405, 'method_not_allowed', `method not allowed (expected ${allowed})`);
  }

  async function handleLogin(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    if (!config.clientId || !config.clientSecret) {
      sendError(res, 503, 'oauth_not_configured', 'GitHub OAuth is not configured');
      return;
    }
    const state = generateState();
    const { verifier, challenge } = createPkcePair();
    const redirectUri = `${requestOrigin(req, url, config.publicBaseUrl)}/auth/callback`;
    const authorizeUrl = buildAuthorizeUrl({
      clientId: config.clientId,
      state,
      codeChallenge: challenge,
      redirectUri,
    });
    sendRedirect(res, authorizeUrl, [
      cookies.set(STATE_COOKIE, state, OAUTH_COOKIE_MAX_AGE_SECONDS),
      cookies.set(VERIFIER_COOKIE, verifier, OAUTH_COOKIE_MAX_AGE_SECONDS),
    ]);
  }

  async function handleCallback(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const oauthError = url.searchParams.get('error');
    if (oauthError) {
      const description = url.searchParams.get('error_description');
      sendError(res, 400, 'oauth_error', description ? `${oauthError}: ${description}` : oauthError);
      return;
    }
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state) {
      sendError(res, 400, 'invalid_request', 'missing code or state query parameter');
      return;
    }
    const expectedState = cookieValue(req, STATE_COOKIE);
    if (!expectedState || !timingSafeStringEqual(expectedState, state)) {
      sendError(res, 400, 'invalid_state', 'oauth state mismatch');
      return;
    }
    const verifier = cookieValue(req, VERIFIER_COOKIE);
    if (!verifier) {
      sendError(res, 400, 'missing_code_verifier', 'PKCE code verifier cookie is missing');
      return;
    }
    if (!config.clientId || !config.clientSecret) {
      sendError(res, 503, 'oauth_not_configured', 'GitHub OAuth is not configured');
      return;
    }

    let accessToken: string;
    try {
      accessToken = await exchangeCode(
        {
          clientId: config.clientId,
          clientSecret: config.clientSecret,
          code,
          codeVerifier: verifier,
          redirectUri: `${requestOrigin(req, url, config.publicBaseUrl)}/auth/callback`,
        },
        fetchImpl,
      );
    } catch (err) {
      logger.warn?.('oauth token exchange failed', err);
      sendError(res, 502, 'token_exchange_failed', 'failed to exchange oauth code for a token');
      return;
    }

    let githubUser: GitHubUser;
    try {
      githubUser = await fetchUser(accessToken, fetchImpl);
    } catch (err) {
      logger.warn?.('oauth user fetch failed', err);
      sendError(res, 502, 'user_fetch_failed', 'failed to fetch the GitHub user');
      return;
    }

    if (
      !isAllowed(githubUser, {
        logins: config.allowedLogins,
        userIds: config.allowedUserIds,
      })
    ) {
      sendError(
        res,
        403,
        'forbidden',
        'this GitHub account is not on the dashboard allowlist',
      );
      return;
    }

    const user = await store.upsertUser({ githubId: githubUser.id, login: githubUser.login });
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
    await store.createSession({
      sessionId: sha256Hex(token),
      userId: user.id,
      expiresAt,
    });

    sendRedirect(res, '/', [
      cookies.set(SESSION_COOKIE, token, SESSION_MAX_AGE_SECONDS),
      cookies.clear(STATE_COOKIE),
      cookies.clear(VERIFIER_COOKIE),
    ]);
  }

  async function handleLogout(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const sid = cookieValue(req, SESSION_COOKIE);
    if (sid) {
      try {
        await store.deleteSession(sha256Hex(sid));
      } catch (err) {
        logger.warn?.('failed to delete session on logout', err);
      }
    }
    sendRedirect(res, '/auth/login', [cookies.clear(SESSION_COOKIE)]);
  }

  async function serveStaticFile(
    res: ServerResponse,
    rootDir: string,
    relativePath: string,
    cacheControl?: string,
  ): Promise<boolean> {
    const root = resolve(rootDir);
    const target = resolve(root, relativePath);
    if (target !== root && !target.startsWith(root + sep)) {
      sendError(res, 404, 'not_found', 'asset not found');
      return true;
    }
    try {
      const body = await readFile(target);
      const type = CONTENT_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream';
      const headers: Record<string, string> = {
        'Content-Type': type,
        'Content-Length': String(body.byteLength),
      };
      if (cacheControl) {
        headers['Cache-Control'] = cacheControl;
      }
      res.writeHead(200, headers);
      res.end(body);
      return true;
    } catch {
      return false;
    }
  }

  function isSpaFallbackPath(path: string): boolean {
    if (path === '/' || /^\/(?:api|auth|assets)(?:\/|$)/.test(path)) {
      return false;
    }
    // Match the client router's single identifier segment and optional trailing slash.
    if (/^\/runs\/[^/]+\/?$/.test(path)) {
      return true;
    }
    const lastSegment = path.slice(path.lastIndexOf('/') + 1);
    return !lastSegment.includes('.');
  }

  async function handleRoot(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if ((await sessionUserId(req)) === null) {
      sendRedirect(res, '/auth/login');
      return;
    }
    if (config.webDistDir) {
      const served = await serveStaticFile(res, config.webDistDir, 'index.html', 'no-cache');
      if (served) {
        return;
      }
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(FALLBACK_INDEX_HTML),
    });
    res.end(FALLBACK_INDEX_HTML);
  }

  async function currentState(): Promise<StateResponse> {
    const snapshot: unknown = await orchestrator.snapshot();
    return toStateResponse(snapshot);
  }

  const handler: HttpHandler = async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    } catch {
      sendError(res, 400, 'invalid_request', 'could not parse request URL');
      return;
    }
    const path = url.pathname;

    try {
      if (path === '/healthz') {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET');
          return;
        }
        sendJson(res, 200, { status: 'ok' });
        return;
      }

      if (path === '/auth/login') {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET');
          return;
        }
        await handleLogin(req, res, url);
        return;
      }

      if (path === '/auth/callback') {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET');
          return;
        }
        await handleCallback(req, res, url);
        return;
      }

      if (path === '/auth/logout') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST');
          return;
        }
        await handleLogout(req, res);
        return;
      }

      if (path === '/') {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET');
          return;
        }
        await handleRoot(req, res);
        return;
      }

      if (path.startsWith('/assets/')) {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET');
          return;
        }
        if (!config.webDistDir) {
          sendError(res, 404, 'not_found', 'asset not found');
          return;
        }
        let relative: string;
        try {
          // Keep the "assets/" prefix: Vite emits files under <dist>/assets/.
          relative = decodeURIComponent(path.slice(1));
        } catch {
          sendError(res, 400, 'invalid_request', 'malformed asset path');
          return;
        }
        const served = await serveStaticFile(
          res,
          config.webDistDir,
          relative,
          'public, max-age=31536000, immutable',
        );
        if (!served) {
          sendError(res, 404, 'not_found', 'asset not found');
        }
        return;
      }

      if (path === '/api/v1/state') {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET');
          return;
        }
        if (!(await requireAuth(req, res))) {
          return;
        }
        sendJson(res, 200, await currentState());
        return;
      }

      if (path === '/api/v1/refresh') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST');
          return;
        }
        if (!(await requireAuth(req, res))) {
          return;
        }
        const result = await orchestrator.requestPoll();
        sendJson(res, 202, {
          queued: Boolean(result?.queued),
          coalesced: Boolean(result?.coalesced),
          requested_at: new Date().toISOString(),
          operations: ['poll', 'reconcile'],
        });
        return;
      }

      if (path.startsWith('/api/v1/')) {
        const rawIdentifier = path.slice('/api/v1/'.length);
        if (!rawIdentifier || rawIdentifier.includes('/')) {
          sendError(res, 404, 'not_found', 'route not found');
          return;
        }
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET');
          return;
        }
        if (!(await requireAuth(req, res))) {
          return;
        }
        let identifier: string;
        try {
          identifier = decodeURIComponent(rawIdentifier);
        } catch {
          sendError(res, 400, 'invalid_request', 'malformed identifier');
          return;
        }
        const state = await currentState();
        const runningEntry = state.running.find((entry) => entry.identifier === identifier);
        if (runningEntry) {
          sendJson(res, 200, { ...runningEntry, status: 'running' });
          return;
        }
        const retryingEntry = state.retrying.find((entry) => entry.identifier === identifier);
        if (retryingEntry) {
          sendJson(res, 200, { ...retryingEntry, status: 'retrying' });
          return;
        }
        sendError(res, 404, 'issue_not_found', `unknown issue identifier: ${identifier}`);
        return;
      }

      // SPA fallback for client-side routes (e.g. /runs/MT-1).
      // WARNING: this MUST stay after the /healthz, /auth/*, /, /assets/*
      // and /api/v1/* branches above — that placement is the safety
      // mechanism. Auth is handled by handleRoot's session check
      // (unauthenticated requests get a 302 to /auth/login). Do not move
      // this above those branches, or /api and /assets requests could
      // incorrectly fall through to the SPA shell.
      if (method === 'GET' && isSpaFallbackPath(path)) {
        await handleRoot(req, res);
        return;
      }

      sendError(res, 404, 'not_found', 'route not found');
    } catch (err) {
      logger.error('unhandled http handler error', err);
      if (!res.headersSent) {
        sendError(res, 500, 'internal_error', 'internal server error');
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  };

  return handler;
}

export function createHttpServer(deps: ServerDeps): Server {
  return createServer(createHttpApp(deps));
}
