# OAuth Logout Configuration for Ministry Platform

> **Scope.** This applies to all four apps built on this auth stack — mp-charts,
> mp-senior-care, event-manager and music-db. They share **one** Ministry
> Platform sign-in client, `TM.Widgets` (`OIDC_CLIENT_ID`), so the MP-side
> configuration below is a single change that covers every app.
>
> **Correction, 2026-09-24.** Earlier revisions of this page said `MPNext`.
> `MPNext` is only the server-to-server data client (`MINISTRY_PLATFORM_CLIENT_ID`).
> Every app signs in, and signs out, through `TM.Widgets`, so that is the client
> whose lists matter.

## Current status, 2026-09-22 — working end to end

| | State |
|---|---|
| App session cleared on sign-out | ✅ |
| MP OIDC session terminated on sign-out | ✅ |
| `id_token_hint` sent on the end-session request | ✅ |
| `client_id` sent on the end-session request (2026-09-29; not a substitute for the hint) | ✅ |
| A copied `session_token` dies at sign-out; a copied cookie pair lasts at most the rest of its 1 h cache (2026-09-29, see 5) | ✅ |
| Post-logout redirect URLs registered on the sign-in client (`TM.Widgets`) | ✅ |
| User returned to the app after sign-out | ✅ verified on care.moodychurch.app |

All four apps share the `TM.Widgets` client and the same code, so a successful
return on one is strong evidence for the rest. Spot-check the others if you
want certainty.

### What finally fixed it, and what did not

Four things were wrong at different times. Worth recording, because they were
invisible and the first one sent the investigation the wrong way.

**1. The hint was never sent.** The code sent `post_logout_redirect_uri` alone
from the Better Auth migration until 2026-09-18. MP runs IdentityServer, which
honours that parameter ONLY when `id_token_hint` is also present — the hint
identifies the client, and without knowing the client it cannot validate the
URI against that client's registered list.

**2. The first attempt to send it did not work, silently.** It read the token
back from the account record with `findAccountByUserId`, which returns nothing
here. The cookie cache (`session.cookieCache`, then `strategy: "jwt"`; `"jwe"` since batch 7) means the session rides in the
cookie and never touches a store, so the session looks healthy; and with no
`database` configured, accounts live in an in-memory adapter belonging to
whichever module instance created it. Sign-in runs in a route handler,
sign-out in a server action, and those are separate bundles. Written to one
instance's memory, read from another's.

Fixed on 2026-09-22 by capturing the token at sign-in in `getUserInfo` and
parking it on `globalThis` — see `src/lib/id-token-store.ts`. The same
chunk-duplication problem this codebase already documents for `serviceCache`.
The full cause was pinned down on 2026-09-29 (see 5): the whole `auth` instance
was duplicated per bundle layer. It is now shared, so the account-record lookup
works too and is the fallback behind the store.

**3. Neither failure surfaced.** Sign-out still worked, so nothing errored and
nothing logged. Two explanations survived for days and no amount of reasoning
could separate them. What settled it was a one-line warning that fires when the
hint cannot be sent, with the reason. It reported `no-mp-account` on the first
real sign-out and pointed straight at cause 2.

**That warning is still in the sign-out action. Leave it there.** If sign-out
ever strands users on MP again, one sign-out tells you whether the app stopped
sending the hint (warning present, with the reason) or something changed on the
MP side (no warning). Every path that ends without a token logs it, including
a lookup that throws (`lookup-failed`), so no line really means the hint went.

**4. After an hour idle, the hint was dropped again (`no-session`).** Found in
the review of the upstream MPNext port (PR #94), 2026-09-24. The sign-out server
action finds the token through the session, and it can read the session only
from the JWT cookie cache (`session_data`, one hour). Its own in-memory store is
the empty instance described in 2. So a user who went an hour without a reload,
tab switch or session refetch got `[signout] id_token_hint omitted (no-session)`
and was stranded on MP's page. Sign-out itself still worked.

Fixed by having the user menu call `authClient.getSession()` immediately before
the server action (`refreshSessionCookie` in
`src/components/user-menu/user-menu.tsx`). `GET /api/auth/get-session` runs in
the auth **route handler**, whose store does hold the session, and it re-issues
a fresh `session_data` cookie. The server-action request that follows carries
that cookie, so the lookup succeeds. The refresh is wrapped so it can never
block sign-out; if it fails, the user signs out without the hint.
`/get-session` was already on the route allowlist, and nothing else changed.

**Superseded 2026-09-29.** With one shared `auth` instance per process (see 5)
the server action reads the same store as `/get-session`, so it finds the
session after the cookie cache lapses. The refresh is kept as a cheap backup and
is no longer required of new sign-out callers.

**5. Sign-out did not revoke a copied session (found 2026-09-29).** Next loads
`src/lib/auth.ts` once per bundle layer, and each copy built its own
`betterAuth()` with its own in-memory store. The callback wrote the session in
the route handler's store; `handleSignOut` deleted it from the server action's,
empty one. Measured on a local production build against a fake MP: a
`session_token` copied before sign-out stayed valid afterwards, its expiry
moving forward, until the process restarted. Fixed by `sharedInstance` in
`src/lib/auth.ts` plus the session settings documented in
`.claude/rules/security.md` (12h absolute, no sliding, `refreshCache: false`).
Re-measured on the fixed build: the copied `session_token` is dead at sign-out,
and a copied `session_token` + `session_data` pair lives only for the rest of
its one-hour cookie cache.

### Verified rather than assumed

Re-tested 2026-09-22: hitting the end-session endpoint with
`post_logout_redirect_uri` and NO hint still returns a logout page carrying
`window.returnUrl = ""`. So the hint is what makes the difference, not a change
on MP's side. `client_id` is not an accepted substitute here either, despite
being allowed by the RP-Initiated Logout spec. (It is sent anyway since
2026-09-29, alongside the hint — spec-conformant and in line with upstream — but
that is not what makes the redirect work.)

## Reference: the MP-side registration

Register these as **Post-Logout Redirect URIs** on the `TM.Widgets` OAuth client.
All four in one list; a client holds a list, and the apps share the client.

```
https://mptools.moodychurch.org
https://care.moodychurch.app
https://events.moodychurch.app
https://musictools.moodychurch.org
```

For local development, add as needed:

```
http://localhost:3000
```

**Match exactly.** IdentityServer compares the `post_logout_redirect_uri`
parameter against the registered list as a literal string. A trailing slash on
one side and not the other is a mismatch. The apps send exactly
`BETTER_AUTH_URL` with no trailing slash and no path, which is why the list
above has neither.

### Sign-in redirect URIs (same client, separate list)

better-auth 1.7 returns users to `/api/auth/callback/ministryplatform`. Our
providerId has **no hyphen**; upstream MPNext's `ministry-platform` path is not
ours. The **Redirect URIs** list on `TM.Widgets` needs, per app:

```
https://mptools.moodychurch.org/api/auth/callback/ministryplatform
https://care.moodychurch.app/api/auth/callback/ministryplatform
https://events.moodychurch.app/api/auth/callback/ministryplatform
https://musictools.moodychurch.org/api/auth/callback/ministryplatform
http://localhost:3000/api/auth/callback/ministryplatform
```

The 1.6 entries (`…/api/auth/oauth2/callback/ministryplatform`) were removed
on 2026-10-27, after every app had run 1.7 for a month. A 1.6 image sends that
old path, so no deployment can roll back to 1.6 any more. The post-logout list
above does not change.

#### Verify the registration (before any soak)

A missing entry fails on **MP's** error page, so it never reaches our
`/auth-error` page or our logs. Check each URI with a request that follows no
redirects and sends no credentials:

```bash
curl -s -o /tmp/p.html -w '%{http_code} %{redirect_url}\n' \
  "https://moody.ministryplatform.com/ministryplatformapi/oauth/connect/authorize?response_type=code&client_id=TM.Widgets&scope=openid&state=probe&redirect_uri=<url-encoded URI>"
```

- `302` to `…/oauth/login?signin=…` means the URI is **registered**.
- `200` means MP refused it. Confirm with `grep 'not registered for the client' /tmp/p.html`.

Run it for all four hosts and localhost, on **both** the new
`/api/auth/callback/ministryplatform` path (must be `302` before that app's
first 1.7 soak). The old `/api/auth/oauth2/callback/ministryplatform` path has
returned `200` (refused) on all five since its removal on 2026-10-27.

**Where.** Not through the MP REST API. Confirmed on 2026-09-18: there is no
OAuth client table in the data dictionary, the OIDC discovery document
advertises no `registration_endpoint`, and there is no Platform page view for
API clients. This is MP administrative configuration, so it goes through
whoever administers the MP tenant.

## Why `id_token_hint` is not optional

MP runs IdentityServer, which honours `post_logout_redirect_uri` **only when
`id_token_hint` is also present**. The hint identifies the client; without it
the server cannot validate the URI against that client's registered list, so it
discards the parameter and shows its own logged-out page.

The observable tell is MP's logout page serving:

```js
window.returnUrl = "";
```

That page exists to bounce the browser back to whoever started the logout. An
empty `returnUrl` means MP could not work out where "back" was.

**Both halves are required**, which is what made this hard to diagnose: either
one missing produces the identical symptom. The hint without registration
strands the user; registration without the hint does nothing, because MP never
gets far enough to consult the list.

## How it is implemented

`src/lib/auth-endsession.ts` builds the URL. `src/components/user-menu/actions.ts`
(`src/components/layout/actions.ts` in music-db) reads the ID token and calls it.

```
${MINISTRY_PLATFORM_BASE_URL}/oauth/connect/endsession
  ?post_logout_redirect_uri=${BETTER_AUTH_URL}
  &client_id=${OIDC_CLIENT_ID}
  &id_token_hint=${ID_TOKEN}
```

`MINISTRY_PLATFORM_BASE_URL` already ends in `/ministryplatformapi`, so the
builder does not add it. The result matches the `end_session_endpoint` in MP's
discovery document exactly.

Order matters in the action: the ID token is read **before** `auth.api.signOut`,
because the session is how the user is identified and signing out destroys it.
The primary source is `src/lib/id-token-store.ts`, filled at sign-in inside
`getUserInfo`; the user's MP account record, in the shared in-memory store, is
the fallback (it keeps the idToken; only the access/refresh tokens are stripped).
`disableProviderLogout: true` keeps better-auth 1.7's own end-session URL out
of the way: with explicit endpoints there is no `end_session_endpoint` for it,
and it would normalise `post_logout_redirect_uri` away from the registered value.

### It degrades rather than fails

The token lookup never throws. These apps use Better Auth's in-memory adapter,
so a session predating a container restart has no stored account to read — a
normal state, not an error. With no hint the URL is still valid: the user is
still signed out, just left on MP's page.

Since 2026-09-29 the session lookup does not depend on a fresh cookie cache:
the server action shares the route handler's store (see 5). The user menu still
refreshes the cache first, as a backup; other callers of `handleSignOut` need
not.

**Known limitation: `/session-error`.** That page signs out a session that has
no `userGuid`, through `<form action={handleSignOut}>`. There is no key to find
the token by, so it always signs out without the hint and leaves the user on
MP's page (the log says `no-mp-account` or `no-session`). This is deliberate and
not worth fixing: the page exists only to give a broken session a way out, and
it still signs the user out of both the app and MP.

### The Content-Security-Policy has to allow it

The end-session redirect is a cross-origin navigation, and `form-action`
governs the **whole redirect chain**, not just its first hop. Every app's
policy names the MP origin through `formActionOrigin` in `src/proxy.ts`. The
policy is **enforced** in production, so removing that would break sign-out for
real users rather than producing a console warning.

## Environment variables

```env
MINISTRY_PLATFORM_BASE_URL=https://moody.ministryplatform.com/ministryplatformapi
BETTER_AUTH_URL=https://mptools.moodychurch.org   # this app's own origin
```

`BETTER_AUTH_URL` is what gets sent as the post-logout URI, so it must appear
verbatim in the registered list above.

## Testing

Sign out of **any one** of the four apps. Because they share the `TM.Widgets`
client, a successful return proves it for all of them.

1. Sign in.
2. Sign out. You should pass through MP briefly and land back on the app.
3. Sign in again. You should be asked for credentials, not signed in silently.

Both steps pass as of 2026-09-22.

**The lapsed-cookie case (4 above), without waiting an hour.** Sign in, open
DevTools → Application → Cookies, and delete ONLY the better-auth cookie whose
name contains `session_data` (keep `session_token`). Then sign out from the
menu. You should land back on the app, and the server log should have no
`[signout]` line. Before 2026-09-29, without the refresh, this is exactly where
the log said `id_token_hint omitted (no-session)` and MP stranded you; since the
auth instance is shared it passes with or without the refresh.

**If it regresses, check the logs first.** A `[signout]` warning means the app
stopped sending the hint and the reason says why. No warning means the app is
doing its part and the problem is MP-side — check the registered string against
`BETTER_AUTH_URL` character for character.

## References

- [OpenID Connect RP-Initiated Logout](https://openid.net/specs/openid-connect-rpinitiated-1_0.html) — `id_token_hint` and `post_logout_redirect_uri`
- [Better Auth](https://www.better-auth.com/)
