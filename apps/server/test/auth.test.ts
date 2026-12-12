import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  buildAuthorizeUrl,
  createCodeChallenge,
  createPkcePair,
  isAllowed,
  parseAllowlist,
  timingSafeStringEqual,
} from '../src/auth.js';

describe('isAllowed', () => {
  it('fails closed when both allowlists are empty', () => {
    expect(isAllowed({ id: 42, login: 'alice' }, { logins: new Set(), userIds: new Set() })).toBe(false);
  });

  it('matches logins case-insensitively', () => {
    expect(
      isAllowed({ id: 1, login: 'Alice' }, { logins: new Set(['alice']), userIds: new Set() }),
    ).toBe(true);
  });

  it('matches numeric user ids as strings', () => {
    expect(
      isAllowed({ id: 42, login: 'alice' }, { logins: new Set(), userIds: new Set(['42']) }),
    ).toBe(true);
  });

  it('rejects users in neither set', () => {
    expect(
      isAllowed(
        { id: 7, login: 'mallory' },
        { logins: new Set(['alice']), userIds: new Set(['42']) },
      ),
    ).toBe(false);
  });
});

describe('PKCE + authorize url', () => {
  it('derives the S256 challenge from the verifier', () => {
    const { verifier, challenge } = createPkcePair();
    const expected = createHash('sha256').update(verifier).digest('base64url');
    expect(challenge).toBe(expected);
    expect(createCodeChallenge(verifier)).toBe(expected);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('builds the authorize url with read:user scope', () => {
    const url = new URL(
      buildAuthorizeUrl({
        clientId: 'cid',
        state: 'st',
        codeChallenge: 'ch',
        redirectUri: 'http://localhost:8080/auth/callback',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('cid');
    expect(url.searchParams.get('scope')).toBe('read:user');
    expect(url.searchParams.get('state')).toBe('st');
    expect(url.searchParams.get('code_challenge')).toBe('ch');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:8080/auth/callback');
  });
});

describe('helpers', () => {
  it('timingSafeStringEqual handles equal, different and length-mismatched inputs', () => {
    expect(timingSafeStringEqual('abc', 'abc')).toBe(true);
    expect(timingSafeStringEqual('abc', 'abd')).toBe(false);
    expect(timingSafeStringEqual('abc', 'abcd')).toBe(false);
  });

  it('parseAllowlist splits, trims and drops empties', () => {
    const { allowedLogins, allowedUserIds } = parseAllowlist(' alice , bob ', ' 42,,7 ');
    expect([...allowedLogins]).toEqual(['alice', 'bob']);
    expect([...allowedUserIds]).toEqual(['42', '7']);
    expect(parseAllowlist(undefined, null)).toEqual({
      allowedLogins: new Set(),
      allowedUserIds: new Set(),
    });
  });
});
