import 'server-only';

import { z } from 'zod';

/**
 * Automatic Google Meet links for sessions (`docs/google-meet.md`). Server only.
 *
 * One Google account per environment (the "platform" account) owns every session's meeting room:
 * the app holds that account's OAuth refresh token (`GOOGLE_MEET_REFRESH_TOKEN`, obtained once with
 * `npm run google:connect`) and creates each room through the Google Meet REST API with OPEN access
 * — anyone who has the link joins straight away, nobody has to be let in. That is the point: the
 * platform account (the organiser) is never on the call, and with the default access everyone not
 * signed in to an invited Google account would wait forever (owner's test, 06.12.2026). Works with
 * a free Gmail account — no Google Workspace, no service account. The scope
 * (`meetings.space.created`) reaches only the rooms this app made.
 *
 * Everything here is best-effort: a Google failure is logged and reported as `null` / `false`,
 * never thrown, so the booking change that asked for it decides what to do (fall back to the
 * Mindsetter's own link, or ask for one). Secrets are never logged.
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const MEET_API = 'https://meet.googleapis.com/v2';
/** One Google request at most… */
const REQUEST_TIMEOUT_MS = 6_000;
/** …and making or closing a room at most this long in all, so accepting never hangs. */
const BUDGET_MS = 15_000;

type Credentials = { clientId: string; clientSecret: string; refreshToken: string };

function credentials(): Credentials | null {
  const clientId = process.env.GOOGLE_MEET_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_MEET_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GOOGLE_MEET_REFRESH_TOKEN?.trim();
  return clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken } : null;
}

/** Whether this environment creates Google Meet links itself (all three variables are set). */
export function isAutoMeetEnabled(): boolean {
  return credentials() !== null;
}

/** Abort after one request's timeout or at the overall deadline, whichever comes first. */
function timeoutSignal(deadline: number): AbortSignal | null {
  const left = Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now());
  return left > 200 ? AbortSignal.timeout(left) : null;
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
});
const tokenErrorSchema = z.object({ error: z.string() });

let cachedToken: { value: string; expiresAt: number } | null = null;

async function accessToken(creds: Credentials, deadline: number): Promise<string | null> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const signal = timeoutSignal(deadline);
  if (!signal) return null;
  try {
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        refresh_token: creds.refreshToken,
        grant_type: 'refresh_token',
      }),
      signal,
      cache: 'no-store',
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsedError = tokenErrorSchema.safeParse(body);
      const code = parsedError.success ? parsedError.data.error : `HTTP ${response.status}`;
      console.error(
        `[google] could not refresh the Google Meet access (${code}).` +
          (code === 'invalid_grant'
            ? ' The connection was revoked or expired: run `npm run google:connect` again.'
            : ''),
      );
      return null;
    }
    const parsed = tokenResponseSchema.safeParse(body);
    if (!parsed.success) {
      console.error('[google] unexpected token response.');
      return null;
    }
    cachedToken = {
      value: parsed.data.access_token,
      expiresAt: Date.now() + parsed.data.expires_in * 1000,
    };
    return cachedToken.value;
  } catch (cause) {
    console.error('[google] token request failed:', cause instanceof Error ? cause.name : cause);
    return null;
  }
}

type GoogleResult = { status: number; body: unknown };

async function callMeet(
  creds: Credentials,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body: object | undefined,
  deadline: number,
): Promise<GoogleResult | null> {
  const token = await accessToken(creds, deadline);
  if (!token) return null;
  const signal = timeoutSignal(deadline);
  if (!signal) return null;
  try {
    const response = await fetch(`${MEET_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal,
      cache: 'no-store',
    });
    if (response.status === 401) cachedToken = null;
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    return { status: response.status, body: parsed };
  } catch (cause) {
    console.error(
      `[google] ${method} meeting failed:`,
      cause instanceof Error ? cause.name : String(cause),
    );
    return null;
  }
}

const googleErrorSchema = z.object({
  error: z.object({ message: z.string(), status: z.string().optional() }),
});

function googleMessage(result: GoogleResult): string {
  const parsed = googleErrorSchema.safeParse(result.body);
  return parsed.success ? parsed.data.error.message : `HTTP ${result.status}`;
}

/**
 * A 403 that only means "this room isn't one of ours" — not a switched-off API, a missing
 * permission or a quota, which would leave our own room open without a word (code review
 * 07.12.2026, M3).
 */
function isForeignRoom(result: GoogleResult): boolean {
  if (result.status !== 403) return false;
  const parsed = googleErrorSchema.safeParse(result.body);
  if (!parsed.success || parsed.data.error.status !== 'PERMISSION_DENIED') return false;
  return !/SERVICE_DISABLED|SCOPE_INSUFFICIENT|RATE_LIMIT|rateLimitExceeded|quota/i.test(
    JSON.stringify(result.body),
  );
}

const spaceSchema = z.object({
  name: z.string().regex(/^spaces\/[\w-]+$/),
  meetingUri: z.string(),
  config: z.object({ accessType: z.string().optional() }).optional(),
});

/** The room's link, only if it really is an https link on meet.google.com. */
function meetUrlOf(candidate: string): string | null {
  try {
    const url = new URL(candidate);
    return url.protocol === 'https:' && url.hostname === 'meet.google.com' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** `abc-defg-hij` from `https://meet.google.com/abc-defg-hij`, or `null` for any other link. */
function meetingCodeOf(meetUrl: string): string | null {
  try {
    const url = new URL(meetUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'meet.google.com') return null;
    const code = url.pathname.replace(/^\/+|\/+$/g, '');
    return /^[a-z0-9-]{3,64}$/i.test(code) ? code : null;
  } catch {
    return null;
  }
}

async function restrict(creds: Credentials, spaceName: string, deadline: number): Promise<boolean> {
  const result = await callMeet(
    creds,
    'PATCH',
    `/${spaceName}?updateMask=config.accessType`,
    { config: { accessType: 'RESTRICTED' } },
    deadline,
  );
  if (result?.status === 200) return true;
  if (result) console.error('[google] could not close the meeting:', googleMessage(result));
  return false;
}

/**
 * A new Google Meet room that anyone with the link joins without knocking, as its https link —
 * or `null` when this environment isn't connected or Google failed. Takes at most `BUDGET_MS`. A
 * room Google made but we didn't get back (timeout) is never shared, so it is harmless.
 */
export async function createOpenMeeting(): Promise<string | null> {
  const creds = credentials();
  if (!creds) return null;
  const deadline = Date.now() + BUDGET_MS;
  const result = await callMeet(
    creds,
    'POST',
    '/spaces',
    { config: { accessType: 'OPEN', entryPointAccess: 'ALL' } },
    deadline,
  );
  if (!result) return null;
  if (result.status !== 200) {
    console.error('[google] could not create the session meeting:', googleMessage(result));
    return null;
  }
  const space = spaceSchema.safeParse(result.body);
  const url = space.success ? meetUrlOf(space.data.meetingUri) : null;
  if (!space.success || !url) {
    console.error('[google] unexpected meeting response.');
    return null;
  }
  if (space.data.config?.accessType !== 'OPEN') {
    // E.g. an account whose admin forbids open meetings: people would wait to be let in forever.
    // Don't hand that link out — the caller falls back to the Mindsetter's own link.
    console.error(
      `[google] the meeting was not made open (${space.data.config?.accessType ?? 'unknown'}).`,
    );
    await restrict(creds, space.data.name, deadline);
    return null;
  }
  return url;
}

/**
 * Close a room this app made (cancelled session): from now on nobody gets in without being let in,
 * and nobody will let them in. Any other link — the Mindsetter's own, or a room the app didn't
 * make (Google answers 403 / 404) — is left alone and counts as done.
 */
export async function closeMeeting(meetUrl: string): Promise<boolean> {
  const creds = credentials();
  const code = meetingCodeOf(meetUrl);
  if (!creds || !code) return false;
  const deadline = Date.now() + BUDGET_MS;
  const found = await callMeet(creds, 'GET', `/spaces/${code}`, undefined, deadline);
  if (!found) return false;
  if (found.status === 404 || isForeignRoom(found)) return true;
  if (found.status !== 200) {
    console.error('[google] could not look the meeting up:', googleMessage(found));
    return false;
  }
  const space = spaceSchema.safeParse(found.body);
  if (!space.success) return false;
  if (space.data.config?.accessType === 'RESTRICTED') return true;
  return restrict(creds, space.data.name, deadline);
}
