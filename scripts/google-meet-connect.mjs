#!/usr/bin/env node
/**
 * Connect the platform Google account that owns the automatic Google Meet rooms
 * (`docs/google-meet.md`). Run once per environment:
 *
 *   npm run google:connect
 *
 * Needs, in `.env.local` (or the environment):
 *   GOOGLE_MEET_CLIENT_ID      — OAuth client of type "Desktop app" (Google Cloud Console), in a
 *                                project with the "Google Meet REST API" enabled
 *   GOOGLE_MEET_CLIENT_SECRET
 *
 * What it does: opens Google's consent page in the browser (sign in with the platform account and
 * allow Google Meet access), receives the answer on a one-time local address (127.0.0.1, random
 * port), exchanges it for a refresh token (PKCE), writes `GOOGLE_MEET_REFRESH_TOKEN` into
 * `.env.local`, then proves it works: creates a test room that anyone with the link can join, and
 * closes it again. The token itself is never printed.
 *
 * For another environment (dev / prod on Vercel) run it with that environment's client, then copy
 * the three values into that environment's settings.
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = join(ROOT, '.env.local');
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/meetings.space.created'];
const MEET_API = 'https://meet.googleapis.com/v2';
const WAIT_MS = 5 * 60_000;

/** Minimal .env parser (KEY="value" / KEY=value), no interpolation. */
function loadEnvLocal() {
  if (!existsSync(ENV_FILE)) return {};
  const out = {};
  for (const raw of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

/** Set (or add) one variable in .env.local, keeping every other line as it is. */
function writeEnvVar(key, value) {
  const text = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8') : '';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.length ? text.split(/\r?\n/) : [];
  const entry = `${key}="${value}"`;
  const index = lines.findIndex((line) => line.trim().startsWith(`${key}=`));
  if (index >= 0) {
    lines[index] = entry;
  } else {
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    lines.push(entry, '');
  }
  writeFileSync(ENV_FILE, lines.join(eol));
}

const base64url = (buffer) => buffer.toString('base64url');

function openBrowser(url) {
  const [command, args] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    spawn(command, args, { stdio: 'ignore', detached: true }).unref();
  } catch {
    // The URL is printed anyway.
  }
}

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

const env = { ...loadEnvLocal(), ...process.env };
const clientId = env.GOOGLE_MEET_CLIENT_ID?.trim();
const clientSecret = env.GOOGLE_MEET_CLIENT_SECRET?.trim();
if (!clientId || !clientSecret) {
  fail(
    'Put GOOGLE_MEET_CLIENT_ID and GOOGLE_MEET_CLIENT_SECRET into .env.local first ' +
      '(Google Cloud Console → OAuth client of type "Desktop app"; see docs/google-meet.md).',
  );
}

const verifier = base64url(randomBytes(32));
const challenge = base64url(createHash('sha256').update(verifier).digest());
const state = base64url(randomBytes(16));

const server = createServer();
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const { port } = server.address();
const redirectUri = `http://127.0.0.1:${port}`;

const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
authUrl.search = new URLSearchParams({
  client_id: clientId,
  redirect_uri: redirectUri,
  response_type: 'code',
  scope: SCOPES.join(' '),
  access_type: 'offline',
  prompt: 'consent',
  code_challenge: challenge,
  code_challenge_method: 'S256',
  state,
}).toString();

console.log('\nOpening Google in your browser. Sign in with the PLATFORM Google account and allow');
console.log('Google Meet access. If the browser did not open, paste this address into it:\n');
console.log(authUrl.toString());
console.log('\nWaiting for Google (5 minutes)…');
openBrowser(authUrl.toString());

const code = await new Promise((done) => {
  const timer = setTimeout(() => fail('No answer from Google within 5 minutes.'), WAIT_MS);
  server.on('request', (req, res) => {
    const url = new URL(req.url ?? '/', redirectUri);
    if (url.pathname !== '/') {
      res.writeHead(404).end();
      return;
    }
    const reply = (status, text) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><meta charset="utf-8"><title>Mindsetis</title>` +
          `<body style="font-family:system-ui;padding:40px;background:#111;color:#eee">` +
          `<p>${text}</p></body>`,
      );
    };
    if (url.searchParams.get('state') !== state) {
      reply(400, 'This answer does not belong to this connection attempt.');
      return;
    }
    clearTimeout(timer);
    const error = url.searchParams.get('error');
    if (error) {
      reply(400, 'Google did not give access. You can close this tab.');
      server.close();
      fail(`Google refused: ${error}.`);
    }
    reply(200, 'Done — you can close this tab and go back to the terminal.');
    server.close();
    done(url.searchParams.get('code'));
  });
});
if (!code) fail('Google sent no authorization code.');

const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: verifier,
  }),
});
const tokens = await tokenResponse.json().catch(() => ({}));
if (!tokenResponse.ok)
  fail(`Google token exchange failed (${tokens.error ?? tokenResponse.status}).`);
if (!String(tokens.scope ?? '').includes('meetings.space.created')) {
  fail('Google Meet access was not allowed (the box for Meet was left unticked). Run again.');
}
if (!tokens.refresh_token) {
  fail(
    'Google returned no refresh token. Remove the app at https://myaccount.google.com/permissions ' +
      'and run this again.',
  );
}

let account = 'the Google account';
try {
  const payload = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString());
  if (payload.email) account = payload.email;
} catch {
  // Only for the message below.
}

writeEnvVar('GOOGLE_MEET_REFRESH_TOKEN', tokens.refresh_token);
console.log(`\n✔ Connected ${account}. GOOGLE_MEET_REFRESH_TOKEN saved to .env.local.`);

// Prove it: an open test room (anyone with the link joins without knocking), closed straight away.
console.log('Checking that an open Google Meet room can be created…');
const auth = { Authorization: `Bearer ${tokens.access_token}`, 'Content-Type': 'application/json' };
const created = await fetch(`${MEET_API}/spaces`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify({ config: { accessType: 'OPEN', entryPointAccess: 'ALL' } }),
});
const space = await created.json().catch(() => ({}));
if (!created.ok) {
  const disabled = JSON.stringify(space).includes('SERVICE_DISABLED');
  fail(
    `The test room could not be created (${space?.error?.message ?? created.status}). ` +
      (disabled
        ? 'Enable the "Google Meet REST API" in this Google Cloud project (APIs & Services → ' +
          'Library), wait a minute and run this again.'
        : 'See docs/google-meet.md.'),
  );
}
if (space?.config?.accessType !== 'OPEN') {
  fail(
    `Google made the room, but not open (${space?.config?.accessType ?? 'unknown'}): people would ` +
      'wait to be let in. This account cannot be used for automatic links.',
  );
}
const closed = await fetch(`${MEET_API}/${space.name}?updateMask=config.accessType`, {
  method: 'PATCH',
  headers: auth,
  body: JSON.stringify({ config: { accessType: 'RESTRICTED' } }),
});
if (!closed.ok) fail('The test room was created, but could not be closed again.');
console.log(`✔ Google Meet works (test room ${space.meetingUri} — already closed).`);
console.log('\nRestart `npm run dev` so the app picks up the new setting.\n');
process.exit(0);
