#!/usr/bin/env node
// AIrave Connect: runs AIrave Studio locally and lets it use your ChatGPT plan through Sign in with ChatGPT.
// Open source (Neural Deep Net). Tokens stay on this machine in a 0600 file, never in the browser.
// Usage: npm run connect   (builds the UI, then serves it on http://127.0.0.1:4317)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  AUTH, API, FIRST_CLIENT, authorizeUrl, newAttempt, newHostId, form, verifyIdToken, hasPlanScope,
  sanitizeResponsesBody, createSseCollector, planErrorStatus, isTrustedRequest, pickDefaultModel,
} from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = process.env.AIRAVE_DIST || path.resolve(here, '..', 'dist');
const UI_PORT = Number(process.env.AIRAVE_PORT || 4317);
const UI_ORIGIN = `http://127.0.0.1:${UI_PORT}`;
const CALLBACK_PORTS = [1455, 1456, 1457, 1458, 1459];
const HOME = process.env.AIRAVE_CONNECT_HOME || (process.platform === 'win32' ? path.join(process.env.APPDATA || os.homedir(), 'airave-connect') : path.join(os.homedir(), '.config', 'airave-connect'));
const HOST_FILE = path.join(HOME, 'host.json');
const CRED_FILE = path.join(HOME, 'credentials.json');
const log = (...a) => console.log('\x1b[36m[airave-connect]\x1b[0m', ...a);

// ---------- local storage (atomic, 0600) ----------
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
function writeJsonSecure(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* Windows: ACLs from the user profile apply */
  }
}
function hostId() {
  const existing = readJson(HOST_FILE);
  if (existing?.hostId) return existing.hostId;
  const created = { hostId: newHostId() };
  writeJsonSecure(HOST_FILE, created);
  return created.hostId;
}

let creds = readJson(CRED_FILE);
let pending = null; // { attempt, clientId, redirectUri, server }
let refreshing = null;
let modelCache = null;

async function fetchJson(url, init) {
  const res = await fetch(url, init);
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(body?.error_description || body?.error?.message || body?.detail || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = body?.error?.code || body?.error;
    throw err;
  }
  return body;
}

// ---------- OAuth ----------
async function startCallbackServer() {
  for (const port of CALLBACK_PORTS) {
    const server = http.createServer(onCallback);
    const ok = await new Promise((resolve) => {
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (ok) return { server, redirectUri: `http://127.0.0.1:${port}/auth/callback` };
  }
  throw new Error('No free callback port (1455-1459).');
}

async function beginLogin() {
  if (pending?.server) pending.server.close();
  const attempt = newAttempt();
  const { server, redirectUri } = await startCallbackServer();
  const clientId = creds?.clientId || null;
  pending = { attempt, clientId, redirectUri, server, startedAt: Date.now() };
  setTimeout(() => {
    if (pending?.attempt === attempt) {
      server.close();
      pending = null;
    }
  }, 10 * 60 * 1000).unref();
  return authorizeUrl({ clientId, hostId: hostId(), redirectUri, attempt, loginHint: creds?.email, idTokenHint: creds?.idToken });
}

function finishPage(res, query) {
  const srv = pending?.server;
  res.writeHead(302, { Location: `${UI_ORIGIN}/?${new URLSearchParams(query)}` });
  res.end();
  pending = null;
  if (srv) setTimeout(() => srv.close(), 500).unref();
}

async function onCallback(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname !== '/auth/callback' || !pending) {
    res.writeHead(404).end('Not found');
    return;
  }
  const p = url.searchParams;
  if (p.get('state') !== pending.attempt.state) {
    res.writeHead(400).end('State mismatch. Start sign-in again from AIrave Studio.');
    return;
  }
  if (p.get('error')) return finishPage(res, { chatgpt: p.get('error') === 'access_denied' ? 'denied' : 'error', reason: p.get('error') });
  const issued = p.get('client_id');
  if (pending.clientId && issued && issued !== pending.clientId) return finishPage(res, { chatgpt: 'error', reason: 'client_id_changed' });
  const clientId = pending.clientId || issued;
  if (!clientId || clientId === FIRST_CLIENT) return finishPage(res, { chatgpt: 'error', reason: 'no_client_id' });
  try {
    const tokens = await fetchJson(AUTH.token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ grant_type: 'authorization_code', client_id: clientId, code: p.get('code'), code_verifier: pending.attempt.verifier, redirect_uri: pending.redirectUri, resource: AUTH.resource }),
    });
    const jwks = await fetchJson(AUTH.jwks);
    const claims = verifyIdToken(tokens.id_token, jwks, { audience: clientId, nonce: pending.attempt.nonce });
    const scopes = tokens.scope || p.get('scope') || '';
    if (creds?.sub && creds.sub !== claims.sub) log('Signed in as a different ChatGPT account; replacing the saved one.');
    creds = {
      clientId,
      sub: claims.sub,
      email: claims.email || null,
      name: claims.name || null,
      idToken: tokens.id_token,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000,
      scopes,
      savedAt: new Date().toISOString(),
    };
    writeJsonSecure(CRED_FILE, creds);
    modelCache = null;
    log(`Signed in${creds.email ? ` as ${creds.email}` : ''}. Plan usage ${hasPlanScope(scopes) ? 'granted' : 'NOT granted'}.`);
    finishPage(res, { chatgpt: hasPlanScope(scopes) ? 'connected' : 'no_plan' });
  } catch (error) {
    log('Sign-in failed:', error.message);
    finishPage(res, { chatgpt: 'error', reason: error.code || 'exchange_failed' });
  }
}

async function accessToken() {
  if (!creds?.accessToken) {
    const e = new Error('Not signed in with ChatGPT.');
    e.code = 'not_signed_in';
    throw e;
  }
  if (Date.now() < creds.expiresAt - 60_000) return creds.accessToken;
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const t = await fetchJson(AUTH.token, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form({ grant_type: 'refresh_token', client_id: creds.clientId, refresh_token: creds.refreshToken, resource: AUTH.resource }),
        });
        creds = { ...creds, accessToken: t.access_token, refreshToken: t.refresh_token || creds.refreshToken, expiresAt: Date.now() + (Number(t.expires_in) || 3600) * 1000, scopes: t.scope || creds.scopes, idToken: t.id_token || creds.idToken };
        writeJsonSecure(CRED_FILE, creds);
      } catch (error) {
        if (error.code === 'invalid_grant') {
          creds = { ...creds, accessToken: null, refreshToken: null };
          writeJsonSecure(CRED_FILE, creds);
        }
        throw error;
      } finally {
        refreshing = null;
      }
    })();
  }
  await refreshing;
  return creds.accessToken;
}

async function signOut() {
  try {
    if (creds?.refreshToken) {
      const disc = await fetchJson(AUTH.discovery);
      if (disc.revocation_endpoint) {
        await fetch(disc.revocation_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ token: creds.refreshToken, token_type_hint: 'refresh_token', client_id: creds.clientId }) });
      }
    }
  } catch (error) {
    log('Revocation failed (continuing):', error.message);
  }
  const keepClient = creds?.clientId ? { clientId: creds.clientId } : null;
  creds = keepClient;
  if (keepClient) writeJsonSecure(CRED_FILE, keepClient);
  else fs.rmSync(CRED_FILE, { force: true });
  modelCache = null;
}

async function listModels() {
  if (modelCache) return modelCache;
  const token = await accessToken();
  const body = await fetchJson(`${API}/models`, { headers: { Authorization: `Bearer ${token}` } });
  const list = (body.models || body.data || []).filter((m) => (m.visibility ? m.visibility === 'list' : true)).map((m) => ({ slug: m.slug || m.id, name: m.display_name || m.slug || m.id }));
  modelCache = { models: list, default: pickDefaultModel(list) };
  return modelCache;
}

async function runResponses(body) {
  const token = await accessToken();
  const { default: defaultModel } = await listModels().catch(() => ({ default: null }));
  const payload = sanitizeResponsesBody(body, defaultModel);
  if (!payload.model) throw Object.assign(new Error('No ChatGPT model available for this account.'), { code: 'no_model' });
  const res = await fetch(`${API}/responses`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(payload) });
  if (!res.ok || !res.body) {
    const txt = await res.text();
    let j = {};
    try {
      j = JSON.parse(txt);
    } catch {
      /* not json */
    }
    throw Object.assign(new Error(j.error?.message || j.detail || `OpenAI returned ${res.status}`), { code: j.error?.code || `http_${res.status}`, status: res.status });
  }
  const collector = createSseCollector();
  const decoder = new TextDecoder();
  for await (const chunk of res.body) collector.push(decoder.decode(chunk, { stream: true }));
  const out = collector.finish();
  return { text: out.text, model: payload.model };
}

// ---------- HTTP server (UI + /connect API) ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin' };

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SECURITY });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('Request too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res) {
  const url = new URL(req.url, UI_ORIGIN);
  let file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) return res.writeHead(403).end();
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) return res.writeHead(500).end('AIrave Studio is not built. Run: npm run connect');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', ...SECURITY });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, UI_ORIGIN);
  if (!url.pathname.startsWith('/connect/')) return serveStatic(req, res);
  if (!isTrustedRequest(req.headers, UI_ORIGIN)) return sendJson(res, 403, { error: { code: 'forbidden_origin', message: 'AIrave Connect only answers AIrave Studio on this machine.' } });
  try {
    if (url.pathname === '/connect/status' && req.method === 'GET') {
      const signedIn = Boolean(creds?.accessToken || creds?.refreshToken);
      let models = null;
      if (signedIn && url.searchParams.get('models') === '1') models = await listModels().catch(() => null);
      return sendJson(res, 200, { connect: true, version: 1, signedIn, email: creds?.email || null, name: creds?.name || null, plan: signedIn && hasPlanScope(creds?.scopes), models: models?.models || null, defaultModel: models?.default || null });
    }
    if (url.pathname === '/connect/login' && req.method === 'GET') {
      const target = await beginLogin();
      res.writeHead(302, { Location: target, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (url.pathname === '/connect/logout' && req.method === 'POST') {
      await signOut();
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/connect/responses' && req.method === 'POST') {
      if (!hasPlanScope(creds?.scopes)) return sendJson(res, 403, { error: { code: 'no_plan_scope', message: 'Plan usage was not granted. Sign in with ChatGPT again and allow plan usage.' } });
      const body = await readBody(req);
      const out = await runResponses(body);
      return sendJson(res, 200, out);
    }
    return sendJson(res, 404, { error: { code: 'not_found', message: 'Unknown Connect route' } });
  } catch (error) {
    const mapped = planErrorStatus(error.code);
    const status = error.code === 'not_signed_in' ? 401 : error.status && error.status >= 400 ? error.status : mapped.status;
    log(`${url.pathname} failed: ${error.code || ''} ${error.message}`);
    return sendJson(res, status, { error: { code: error.code || 'connect_error', message: mapped.hint || error.message, detail: error.message, kind: mapped.kind } });
  }
});

server.listen(UI_PORT, '127.0.0.1', () => {
  log(`AIrave Studio is running at ${UI_ORIGIN}`);
  log(`Credentials folder: ${HOME}`);
  log(creds?.accessToken ? `Signed in${creds.email ? ` as ${creds.email}` : ''}.` : 'Not signed in yet: click "Continue with ChatGPT" in Settings.');
  if (!process.argv.includes('--no-open')) {
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', UI_ORIGIN]] : process.platform === 'darwin' ? ['open', [UI_ORIGIN]] : ['xdg-open', [UI_ORIGIN]];
    try {
      spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref();
    } catch {
      /* open it yourself */
    }
  }
});
