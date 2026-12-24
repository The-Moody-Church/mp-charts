import { auth } from "@/lib/auth";
import { MP_PROVIDER_ID } from "@/lib/auth-endsession";
import { MAX_CALLBACK_URL_LENGTH } from "@/lib/auth-callback-url";
import { toNextJsHandler } from "better-auth/next-js";
import { NextRequest } from "next/server";

const { GET: betterAuthGET, POST: betterAuthPOST } = toNextJsHandler(auth);

/**
 * Deny-by-default allowlist of better-auth endpoints reachable over HTTP.
 *
 * better-auth 1.7.18 mounts 30 endpoints under this catch-all. This app's
 * browser client calls exactly three:
 *
 * | Method | Path                        | Caller                                               |
 * |--------|-----------------------------|------------------------------------------------------|
 * | GET    | /get-session                | `authClient.useSession()` — src/components/sign-in/sign-in.tsx, src/contexts/user-context.tsx, src/contexts/session-context.tsx, src/components/layout/session-guard.tsx (plus its `refetch()` at the session's `expiresAt` + 5 s, and "check again"); `sessionOptions.refetchInterval` in src/lib/auth-client.ts (client-wide poll: one GET per tab every 300 s while a session is held); `authClient.getSession()` — src/components/user-menu/user-menu.tsx (re-mints the cookie cache before sign-out) |
 * | POST   | /sign-in/social             | `authClient.signIn.social()` — src/components/sign-in/sign-in.tsx |
 * | GET    | /callback/ministryplatform  | Ministry Platform's redirect after login              |
 *
 * `/callback/ministryplatform` is `/callback/${MP_PROVIDER_ID}` — OUR provider
 * id, no hyphen. Upstream MPNext's is `ministry-platform`; do not copy theirs.
 * The redirect URI registered on MP's TM.Widgets client must be
 * `${BETTER_AUTH_URL}/api/auth/callback/ministryplatform`.
 *
 * Everything reached through `auth.api.*` runs in-process from server actions
 * and server components and never touches this route, so it needs no entry.
 *
 * `/sign-out` is deliberately absent: sign-out runs server-side via
 * `auth.api.signOut` in src/components/user-menu/actions.ts. Adding
 * `authClient.signOut()` in the browser would require adding `POST /sign-out`
 * here first — the 404 makes that omission loud instead of silent.
 *
 * `/error` is deliberately absent: OAuth callback failures now redirect to our
 * own /auth-error page via `onAPIError.errorURL` in src/lib/auth.ts.
 *
 * This is the PRIMARY control — closed to any endpoint a future better-auth
 * version adds, until it is deliberately opened here. `disabledAuthPaths` in
 * src/lib/auth.ts is defense in depth. (F7, upstream MPNext 91d226f.)
 */
export const allowedAuthRoutes = {
  GET: ["/get-session", "/callback/ministryplatform"],
  POST: ["/sign-in/social"],
} as const;

/**
 * The ONLY body keys POST /sign-in/social may carry. 1.7's endpoint also
 * accepts `idToken` (a state-less session-minting branch), `scopes` (merged
 * into the authorize request — would re-open offline_access despite
 * auth-scopes.test.ts), `additionalParams`, `loginHint`, `requestSignUp`,
 * `errorCallbackURL` (overrides onAPIError.errorURL), `newUserCallbackURL` and
 * `additionalData`. Our client sends exactly these two.
 */
export const allowedSignInSocialKeys = ["provider", "callbackURL"] as const;

/**
 * Largest `POST /sign-in/social` body this route will read, in bytes. Our
 * client sends `{ provider, callbackURL }` — a few hundred bytes at most, and
 * under ~2.1 KB even at the `callbackURL` cap (`MAX_CALLBACK_URL_LENGTH`,
 * src/lib/auth-callback-url.ts; the sign-in page itself stays below it, at
 * `MAX_SIGN_IN_CALLBACK_URL_LENGTH`). Without a cap, one
 * anonymous request with a multi-megabyte relative `callbackURL` passes
 * better-auth's `isSafeRelativeURL`, is copied into the encrypted OAuth state
 * cookie, and comes back as a Set-Cookie roughly twice its size (memory/CPU
 * denial of service) — and this filter runs BEFORE better-auth's rate
 * limiter. (Upstream MPNext 48a871b.)
 */
const MAX_SIGN_IN_SOCIAL_BODY_BYTES = 4096;

/**
 * Read a request body with a hard byte cap. Returns `null` (and stops reading)
 * as soon as more than `limit` bytes arrive, so this filter never parses, and
 * better-auth never receives, more than the cap, whatever Content-Length says.
 * This is also the first read of the body: src/proxy.ts does not match
 * /api/auth (since 2026-11-09), so Next no longer copies up to 10 MB of it and
 * waits for it to end before this handler runs (getCloneableBody,
 * next/dist/server/body-streams.js). Measured on a local 16.4.5 standalone
 * build: 20 concurrent 9 MB bodies now get their 404 in under 40 ms, where
 * they previously held about 10 MB each with no response. Whatever the client
 * sends after the 404 is discarded by Node, not kept. One residual: a body
 * that declares a size within the cap and then stalls holds its connection
 * until Node's 300 s request timeout, at a few KB of memory.
 */
async function readBodyWithLimit(
  body: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      // Stop reading; do NOT `await reader.cancel()`. This is a `clone()`
      // (a tee branch), and a tee branch's cancel promise settles only once
      // BOTH branches are cancelled — the original never is on this path, so
      // awaiting it hangs the request. Releasing the lock is enough: a tee
      // pulls from its source only when a branch is read, and neither will be.
      reader.releaseLock();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Body filter for `POST /sign-in/social`. Every refusal — wrong content type,
 * oversized, unparseable JSON, a non-object, an unknown key, a different
 * provider, a non-string or overlong `callbackURL` — gets the same 404 as a
 * non-allowlisted path, so the filter reveals nothing about which check
 * tripped.
 *
 * Size is capped twice: a declared Content-Length over
 * `MAX_SIGN_IN_SOCIAL_BODY_BYTES` (or a malformed one) is refused before this
 * filter clones or reads anything (see readBodyWithLimit), and the clone is
 * then read with the same hard cap (a chunked body carries no Content-Length).
 * The capped bytes are parsed
 * the way better-call's `request.json()` parses them — the Fetch spec's "parse
 * JSON from bytes": UTF-8 decode with a leading BOM stripped and invalid
 * sequences replaced (what `new TextDecoder()` does with its defaults), then
 * `JSON.parse`. So the filter and better-auth still see the same object.
 *
 * Reads a `clone()` so the original body stream is still intact for
 * better-auth.
 */
async function isAllowedSignInSocialBody(request: NextRequest): Promise<boolean> {
  // Pin the content type BEFORE parsing, so this filter and better-auth read
  // the body the same way. better-call matches the header by substring: a
  // multi-valued `text/html, application/json, application/x-www-form-urlencoded`
  // passes its JSON gate and is then parsed as FORM DATA, while this filter
  // would have read the raw JSON — letting keys past it. Exactly
  // `application/json` (parameters allowed) is what our client sends. Node's
  // HTTP parser keeps only the FIRST Content-Type line of a repeated header,
  // so this filter and better-call read the same value (measured 2026-09-29
  // on a standalone build: json then form is parsed as JSON by both; form
  // then json is 404). A comma-joined value (Fetch Headers semantics, or an
  // intermediary that merges repeated headers) is refused by the ',' check
  // (pinned in route.test.ts).
  //
  // Matched with an anchored regex, NOT `.trim()`: `Headers` has already
  // stripped the HTTP whitespace (space, tab, CR, LF) around the value, but
  // `String.prototype.trim()` also strips U+00A0 and U+FEFF. A
  // ` application/json` value would then pass here while better-call's
  // anchored /^application\/json/ does not match it — so it would reach
  // better-auth (a 400, or a logged 500 from `formData()` with a form type in
  // a parameter) instead of getting this filter's 404.
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes(",") || !/^application\/json[ \t]*(?:;|$)/.test(contentType)) {
    return false;
  }
  const contentLength = request.headers.get("content-length");
  if (
    contentLength !== null &&
    (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_SIGN_IN_SOCIAL_BODY_BYTES)
  ) {
    return false;
  }
  const stream = request.clone().body;
  if (stream === null) return false;
  let body: unknown;
  try {
    const bytes = await readBodyWithLimit(stream, MAX_SIGN_IN_SOCIAL_BODY_BYTES);
    if (bytes === null) return false;
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return false;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body);
  if (!keys.every((k) => (allowedSignInSocialKeys as readonly string[]).includes(k))) {
    return false;
  }
  const { provider, callbackURL } = body as { provider?: unknown; callbackURL?: unknown };
  if (
    "callbackURL" in body &&
    (typeof callbackURL !== "string" || callbackURL.length > MAX_CALLBACK_URL_LENGTH)
  ) {
    return false;
  }
  return provider === MP_PROVIDER_ID;
}

/**
 * Path of the request relative to this route's mount point (`/api/auth`), with
 * trailing slashes stripped. Exact string matching only — no regex, no prefix
 * matching — so `/get-session/../list-accounts` (which `NextRequest`/`URL`
 * normalizes to `/api/auth/list-accounts` before this runs) resolves to a real
 * but non-allowlisted path, and `/get-sessionX` simply never equals an entry.
 */
function relativeAuthPath(request: NextRequest): string {
  const { pathname } = request.nextUrl;
  const withoutPrefix = pathname.startsWith("/api/auth")
    ? pathname.slice("/api/auth".length)
    : pathname;
  const withoutTrailingSlashes = withoutPrefix.replace(/\/+$/, "");
  return withoutTrailingSlashes === "" ? "/" : withoutTrailingSlashes;
}

/**
 * Marks a response from this route as uncacheable (upstream MPNext 721d6e5).
 * Every response here is session-bearing or about the session: the OAuth
 * callback's 302 sets the session cookies, `/get-session` returns the user, and
 * `/sign-in/social` sets the `oauth_state` cookie. better-auth 1.7.18 sets
 * `no-store` only on `/get-session` (dist/api/routes/session.mjs), so it is set
 * here on every return path, 404s included. Cloudflare sits in front of every
 * endpoint: one cache rule changed later must not be able to hand one user's
 * Set-Cookie to another.
 *
 * Set in place where possible. A response whose headers are immutable (one
 * built with `Response.redirect()`, say) throws on `set`, so it is copied
 * first: status, status text, headers (Set-Cookie included) and body stream.
 * Exported for the copy-path test.
 */
export function withNoStore(response: Response): Response {
  try {
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    const copy = new Response(response.body, response);
    copy.headers.set("Cache-Control", "no-store");
    return copy;
  }
}

const NOT_FOUND = () =>
  new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });

export async function GET(request: NextRequest) {
  const path = relativeAuthPath(request);
  if (!(allowedAuthRoutes.GET as readonly string[]).includes(path)) {
    return NOT_FOUND();
  }
  return withNoStore(await betterAuthGET(request));
}

export async function POST(request: NextRequest) {
  const path = relativeAuthPath(request);
  if (!(allowedAuthRoutes.POST as readonly string[]).includes(path)) {
    return NOT_FOUND();
  }
  if (path === "/sign-in/social" && !(await isAllowedSignInSocialBody(request))) {
    return NOT_FOUND();
  }
  return withNoStore(await betterAuthPOST(request));
}
