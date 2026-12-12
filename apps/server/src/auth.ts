import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * GitHub OAuth (authorization-code + PKCE) helpers and the login allowlist.
 * All network calls go through an injectable fetch so tests never touch
 * the real GitHub API.
 */

export type FetchImpl = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface GitHubUser {
  id: number;
  login: string;
  [key: string]: unknown;
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createCodeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'utf8').digest('base64url');
}

/** PKCE pair: 32 random bytes -> base64url verifier, S256 challenge. */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createCodeChallenge(verifier) };
}

export function generateState(): string {
  return randomBytes(32).toString('base64url');
}

/** Constant-time string compare (false on length mismatch). */
export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function buildAuthorizeUrl(args: {
  clientId: string;
  state: string;
  codeChallenge: string;
  redirectUri?: string;
}): string {
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', args.clientId);
  if (args.redirectUri) {
    url.searchParams.set('redirect_uri', args.redirectUri);
  }
  url.searchParams.set('scope', 'read:user');
  url.searchParams.set('state', args.state);
  url.searchParams.set('code_challenge', args.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export async function exchangeCode(
  args: {
    clientId: string;
    clientSecret: string;
    code: string;
    codeVerifier?: string;
    redirectUri?: string;
  },
  fetchImpl: FetchImpl = fetch,
): Promise<string> {
  const body: Record<string, string> = {
    client_id: args.clientId,
    client_secret: args.clientSecret,
    code: args.code,
  };
  if (args.codeVerifier) {
    body.code_verifier = args.codeVerifier;
  }
  if (args.redirectUri) {
    body.redirect_uri = args.redirectUri;
  }

  const response = await fetchImpl('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'symphony-server',
    },
    body: JSON.stringify(body),
  });

  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const detail =
      payload && typeof payload.error === 'string'
        ? payload.error
        : `token exchange failed with status ${response.status}`;
    throw new Error(detail);
  }
  if (payload && typeof payload.error === 'string') {
    throw new Error(payload.error);
  }
  const accessToken = payload?.access_token;
  if (typeof accessToken !== 'string' || accessToken.length === 0) {
    throw new Error('token exchange response did not include an access token');
  }
  return accessToken;
}

export async function fetchUser(
  accessToken: string,
  fetchImpl: FetchImpl = fetch,
): Promise<GitHubUser> {
  const response = await fetchImpl('https://api.github.com/user', {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${accessToken}`,
      'User-Agent': 'symphony-server',
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub user fetch failed with status ${response.status}`);
  }
  const payload = (await response.json()) as Record<string, unknown>;
  const id = payload.id;
  const login = payload.login;
  if (typeof id !== 'number' || typeof login !== 'string' || login.length === 0) {
    throw new Error('GitHub user response did not include a numeric id and login');
  }
  return { ...payload, id, login };
}

/**
 * Allowlist check. Fail-closed: when both sets are empty nobody is allowed
 * in. Login matching is case-insensitive (GitHub logins are).
 */
export function isAllowed(
  user: { id: number | string; login: string },
  allow: { logins: ReadonlySet<string> | readonly string[]; userIds: ReadonlySet<string> | readonly string[] },
): boolean {
  const logins = allow.logins instanceof Set ? allow.logins : new Set(allow.logins);
  const userIds = allow.userIds instanceof Set ? allow.userIds : new Set(allow.userIds);
  if (logins.size === 0 && userIds.size === 0) {
    return false;
  }
  const login = user.login.trim().toLowerCase();
  for (const candidate of logins) {
    if (candidate.trim().toLowerCase() === login) {
      return true;
    }
  }
  return userIds.has(String(user.id));
}

/** Parse comma-separated env allowlists into the sets used by isAllowed. */
export function parseAllowlist(
  loginsEnv?: string | null,
  userIdsEnv?: string | null,
): { allowedLogins: Set<string>; allowedUserIds: Set<string> } {
  const split = (value?: string | null): Set<string> =>
    new Set(
      (value ?? '')
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    );
  return { allowedLogins: split(loginsEnv), allowedUserIds: split(userIdsEnv) };
}
