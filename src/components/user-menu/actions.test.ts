import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

const { mockSignOut, mockGetSession, mockFindAccountByUserId, mockRedirect } = vi.hoisted(() => ({
  mockSignOut: vi.fn(),
  mockGetSession: vi.fn(),
  mockFindAccountByUserId: vi.fn(),
  mockRedirect: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  auth: {
    api: {
      signOut: mockSignOut,
      getSession: mockGetSession,
    },
    $context: Promise.resolve({
      internalAdapter: { findAccountByUserId: mockFindAccountByUserId },
    }),
  },
}));

vi.mock('next/headers', () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
}));

import { handleSignOut } from './actions';
import { rememberIdToken, __resetIdTokenStore } from '@/lib/id-token-store';
import { MP_PROVIDER_ID } from '@/lib/auth-endsession';

const GUID = 'ab12cd34-ef56-7890-abcd-ef1234567890';
const signedIn = { user: { id: 'user-1', userGuid: GUID } };

/** The URL handleSignOut redirected to, parsed. */
function redirectedTo(): URL {
  expect(mockRedirect).toHaveBeenCalledTimes(1);
  return new URL(mockRedirect.mock.calls[0][0] as string);
}

describe('handleSignOut', () => {
  const originalEnv = process.env;
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    __resetIdTokenStore();
    process.env = { ...originalEnv };
    process.env.MINISTRY_PLATFORM_BASE_URL = 'https://mp.example.com';
    process.env.BETTER_AUTH_URL = 'https://myapp.example.com';
    process.env.OIDC_CLIENT_ID = 'TM.Widgets';
    mockGetSession.mockResolvedValue(null);
    mockFindAccountByUserId.mockResolvedValue([]);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterAll(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it('should call auth.api.signOut', async () => {
    mockSignOut.mockResolvedValueOnce(undefined);

    await handleSignOut();

    expect(mockSignOut).toHaveBeenCalledWith({
      headers: expect.any(Headers),
    });
  });

  it('should redirect to MP end session URL', async () => {
    mockSignOut.mockResolvedValueOnce(undefined);

    await handleSignOut();

    expect(mockRedirect).toHaveBeenCalledWith(
      expect.stringContaining('https://mp.example.com/oauth/connect/endsession')
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      expect.stringContaining('post_logout_redirect_uri=https%3A%2F%2Fmyapp.example.com')
    );
  });

  it('should throw when MINISTRY_PLATFORM_BASE_URL is missing', async () => {
    delete process.env.MINISTRY_PLATFORM_BASE_URL;
    mockSignOut.mockResolvedValueOnce(undefined);

    await expect(handleSignOut()).rejects.toThrow('[env] MINISTRY_PLATFORM_BASE_URL is not set');
    // The local session is still cleared before the configuration check.
    expect(mockSignOut).toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  // Audit N19: no localhost post_logout_redirect_uri fallback any more.
  it('should throw, not redirect to localhost, when BETTER_AUTH_URL is unset', async () => {
    delete process.env.BETTER_AUTH_URL;
    mockSignOut.mockResolvedValueOnce(undefined);

    await expect(handleSignOut()).rejects.toThrow('[env] BETTER_AUTH_URL is not set');
    expect(mockSignOut).toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('should refuse an http:// MINISTRY_PLATFORM_BASE_URL without redirecting', async () => {
    process.env.MINISTRY_PLATFORM_BASE_URL = 'http://mp.example.com';
    mockSignOut.mockResolvedValueOnce(undefined);

    await expect(handleSignOut()).rejects.toThrow('MINISTRY_PLATFORM_BASE_URL must use https://');
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('should normalize trailing slashes on both URLs, keeping the MP path', async () => {
    process.env.MINISTRY_PLATFORM_BASE_URL = 'https://mp.example.com/ministryplatformapi/';
    process.env.BETTER_AUTH_URL = 'https://myapp.example.com/';
    mockSignOut.mockResolvedValueOnce(undefined);

    await handleSignOut();

    const url = redirectedTo();
    expect(url.origin + url.pathname).toBe('https://mp.example.com/ministryplatformapi/oauth/connect/endsession');
    expect(url.searchParams.get('post_logout_redirect_uri')).toBe('https://myapp.example.com');
  });

  describe('id_token_hint', () => {
    // Without it MP ignores post_logout_redirect_uri and leaves the user on its
    // own logged-out page. See src/lib/auth-endsession.ts.
    //
    // Every sign-out that goes without the hint logs the same
    // "[signout] id_token_hint omitted (<reason>)" line, so that its ABSENCE on
    // a stranded sign-out proves the app sent the hint.

    it('sends the ID token captured at sign-in, and says nothing', async () => {
      // The positive control for the cases below: "no warning" must mean
      // "hint sent", so the happy path has to be silent.
      rememberIdToken(GUID, 'id.token.jwt');
      mockGetSession.mockResolvedValue(signedIn);

      await handleSignOut();

      expect(redirectedTo().searchParams.get('id_token_hint')).toBe('id.token.jwt');
      expect(redirectedTo().searchParams.get('client_id')).toBe('TM.Widgets');
      expect(warn).not.toHaveBeenCalled();
    });

    it('still signs out without a session, and says why (no-session)', async () => {
      // What an expired session, or a restart after the cookie cache lapsed,
      // looks like from here.
      mockGetSession.mockResolvedValue(null);

      await handleSignOut();

      expect(mockSignOut).toHaveBeenCalledTimes(1);
      expect(redirectedTo().searchParams.has('id_token_hint')).toBe(false);
      expect(mockRedirect).toHaveBeenCalledWith(expect.not.stringContaining('id_token_hint'));
      // client_id is still sent (on MP it does not replace the hint).
      expect(redirectedTo().searchParams.get('client_id')).toBe('TM.Widgets');
      // Exactly one line, and it starts with the "hint omitted" tag: a log
      // search for lines beginning "[signout]" has to find it.
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/^\[signout\] id_token_hint omitted \(no-session\)/)
      );
    });

    it('never lets a failed lookup block sign-out, and warns like every other no-hint path', async () => {
      rememberIdToken(GUID, 'id.token.jwt');
      mockGetSession.mockRejectedValue(new TypeError('boom'));

      await handleSignOut();

      expect(mockSignOut).toHaveBeenCalledTimes(1);
      expect(redirectedTo().searchParams.has('id_token_hint')).toBe(false);
      expect(mockRedirect).toHaveBeenCalledWith(expect.not.stringContaining('id_token_hint'));
      // The error itself is still logged, reduced to name and message.
      expect(error).toHaveBeenCalledWith('signout.idToken.lookup', {
        name: 'TypeError',
        message: 'boom',
      });
      // The same "hint omitted" line as every other no-hint path, so its
      // absence from the log really does mean the hint was sent.
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/^\[signout\] id_token_hint omitted \(lookup-failed\)/)
      );
      // And the token itself is never logged.
      const logged = [...warn.mock.calls, ...error.mock.calls]
        .flat()
        .map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
        .join(' ');
      expect(logged).not.toContain('id.token.jwt');
    });

    it('never logs the token', async () => {
      // The happy path: the token is found and sent, and appears in no log line.
      rememberIdToken(GUID, 'secret.jwt.value');
      mockGetSession.mockResolvedValue(signedIn);

      await handleSignOut();

      expect(redirectedTo().searchParams.get('id_token_hint')).toBe('secret.jwt.value');
      const logged = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
      expect(logged).not.toContain('secret.jwt.value');
    });

    // The fallback. The process-wide store gives each token out once and is
    // emptied by a restart, so a signed-in user can have nothing there; the
    // hint then comes from the user's MP account row.

    it('falls back to the ID token on the MP account row, and says nothing', async () => {
      mockGetSession.mockResolvedValue(signedIn);
      mockFindAccountByUserId.mockResolvedValue([
        { providerId: 'another-provider', idToken: 'other.provider.jwt' },
        { providerId: MP_PROVIDER_ID, idToken: 'row.token.jwt' },
      ]);

      await handleSignOut();

      expect(mockFindAccountByUserId).toHaveBeenCalledWith('user-1');
      expect(redirectedTo().searchParams.get('id_token_hint')).toBe('row.token.jwt');
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    });

    it.each([
      ['no account rows', []],
      ["only another provider's row", [{ providerId: 'another-provider', idToken: 'other.provider.jwt' }]],
      ['no row list at all', null],
    ])('still signs out with %s, and says why (no-mp-account)', async (_label, rows) => {
      mockGetSession.mockResolvedValue(signedIn);
      mockFindAccountByUserId.mockResolvedValue(rows);

      await handleSignOut();

      expect(mockSignOut).toHaveBeenCalledTimes(1);
      // Another provider's token is never sent to MP in its place.
      expect(redirectedTo().searchParams.has('id_token_hint')).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/^\[signout\] id_token_hint omitted \(no-mp-account\)/)
      );
      // A normal state, not a failed lookup.
      expect(error).not.toHaveBeenCalled();
    });

    it('still signs out when the MP account row has no ID token, and says why (account-has-no-id-token)', async () => {
      mockGetSession.mockResolvedValue(signedIn);
      mockFindAccountByUserId.mockResolvedValue([{ providerId: MP_PROVIDER_ID, idToken: null }]);

      await handleSignOut();

      expect(mockSignOut).toHaveBeenCalledTimes(1);
      expect(redirectedTo().searchParams.has('id_token_hint')).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/^\[signout\] id_token_hint omitted \(account-has-no-id-token\)/)
      );
      expect(error).not.toHaveBeenCalled();
    });

    it('looks for the hint before it clears the session', async () => {
      // The session is how the user is identified, and signing out destroys
      // it: a lookup made afterwards finds nothing.
      const order: string[] = [];
      mockGetSession.mockImplementationOnce(async () => {
        order.push('getSession');
        return signedIn;
      });
      mockFindAccountByUserId.mockImplementationOnce(async () => {
        order.push('findAccountByUserId');
        return [{ providerId: MP_PROVIDER_ID, idToken: 'row.token.jwt' }];
      });
      mockSignOut.mockImplementationOnce(async () => {
        order.push('signOut');
      });

      await handleSignOut();

      expect(order).toEqual(['getSession', 'findAccountByUserId', 'signOut']);
      expect(redirectedTo().searchParams.get('id_token_hint')).toBe('row.token.jwt');
    });
  });
});
