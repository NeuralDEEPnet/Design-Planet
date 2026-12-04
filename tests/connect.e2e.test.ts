// End-to-end: AIrave Connect against a local fake of OpenAI auth + Responses. No real account or network.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

const FAKE = 47911;
const UI = 47912;
const UI_ORIGIN = `http://127.0.0.1:${UI}`;
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');
let lastNonce = '';
let lastResponsesBody: Record<string, unknown> | null = null;
const seenTokenBodies: URLSearchParams[] = [];

function idToken(aud: string, nonce: string) {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
  const p = b64u(JSON.stringify({ iss: `http://127.0.0.1:${FAKE}`, aud, sub: 'user-1', email: 'tomas@example.com', nonce, exp: Math.floor(Date.now() / 1000) + 3600 }));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey);
  return `${h}.${p}.${b64u(sig)}`;
}

const fake = http.createServer(async (req, res) => {
  const url = new URL(req.url!, `http://127.0.0.1:${FAKE}`);
  const body = await new Promise<string>((r) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => r(d)); });
  if (url.pathname === '/api/accounts/authorize') {
    lastNonce = url.searchParams.get('nonce')!;
    expect(url.searchParams.get('client_id')).toBe('dynamic_agent_client');
    expect(url.searchParams.get('agent_name_hint')).toBe('AIrave Studio');
    expect(url.searchParams.get('ext_agent_host_id')).toMatch(/^urn:uuid:/);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toContain('chatgpt.tokens.use.direct');
    const cb = new URL(url.searchParams.get('redirect_uri')!);
    cb.searchParams.set('code', 'code-123');
    cb.searchParams.set('state', url.searchParams.get('state')!);
    cb.searchParams.set('client_id', 'oaiapp_test');
    cb.searchParams.set('scope', 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke');
    res.writeHead(302, { Location: cb.toString() }).end();
  } else if (url.pathname === '/api/accounts/oauth/token') {
    const f = new URLSearchParams(body);
    seenTokenBodies.push(f);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id_token: idToken('oaiapp_test', lastNonce), access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600, token_type: 'Bearer', scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct' }));
  } else if (url.pathname === '/.well-known/jwks.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
  } else if (url.pathname === '/v1/models') {
    expect(req.headers.authorization).toBe('Bearer at-1');
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ models: [{ slug: 'gpt-hidden', visibility: 'hide' }, { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol', visibility: 'list' }] }));
  } else if (url.pathname === '/v1/responses') {
    lastResponsesBody = JSON.parse(body);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"{\\"tagline\\":"}\n\n');
    res.write('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"\\"Neon ready\\"}"}\n\n');
    res.end('event: response.completed\ndata: {"type":"response.completed","response":{"id":"r1","output":[]}}\n\n');
  } else res.writeHead(404).end();
});

let proc: ChildProcess;
let home: string;
const headers = { Host: `127.0.0.1:${UI}`, Origin: UI_ORIGIN };

beforeAll(async () => {
  await new Promise<void>((r) => fake.listen(FAKE, '127.0.0.1', r));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'airave-connect-'));
  fs.mkdirSync(path.join(home, 'dist'));
  fs.writeFileSync(path.join(home, 'dist', 'index.html'), '<!doctype html><title>AIrave</title>');
  proc = spawn(process.execPath, ['connect/airave-connect.mjs', '--no-open'], {
    env: { ...process.env, AIRAVE_PORT: String(UI), AIRAVE_CONNECT_HOME: path.join(home, 'cfg'), AIRAVE_DIST: path.join(home, 'dist'), AIRAVE_TEST_AUTH_BASE: `http://127.0.0.1:${FAKE}`, AIRAVE_TEST_API_BASE: `http://127.0.0.1:${FAKE}/v1` },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('connect did not start')), 8000);
    proc.stdout!.on('data', (d) => { if (String(d).includes('is running')) { clearTimeout(t); resolve(); } });
  });
}, 15000);

afterAll(() => {
  proc?.kill();
  fake.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('AIrave Connect end to end', () => {
  it('serves the UI and reports signed-out status', async () => {
    expect(await (await fetch(UI_ORIGIN)).text()).toContain('AIrave');
    const s = await (await fetch(`${UI_ORIGIN}/connect/status`, { headers })).json();
    expect(s).toMatchObject({ connect: true, signedIn: false, plan: false });
  });

  it('refuses other websites (CSRF / DNS rebinding)', async () => {
    expect((await fetch(`${UI_ORIGIN}/connect/status`, { headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await fetch(`${UI_ORIGIN}/connect/responses`, { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' })).status).toBe(403);
  });

  it('signs in with dynamic registration, PKCE and a verified ID token, then stores tokens 0600', async () => {
    const login = await fetch(`${UI_ORIGIN}/connect/login`, { headers, redirect: 'manual' });
    expect(login.status).toBe(302);
    const authz = await fetch(login.headers.get('location')!, { redirect: 'manual' });
    const callback = authz.headers.get('location')!;
    expect(callback).toMatch(/^http:\/\/127\.0\.0\.1:145\d\/auth\/callback\?/);
    const done = await fetch(callback, { redirect: 'manual' });
    expect(done.headers.get('location')).toBe(`${UI_ORIGIN}/?chatgpt=connected`);
    const tokenReq = seenTokenBodies[0];
    expect(tokenReq.get('grant_type')).toBe('authorization_code');
    expect(tokenReq.get('client_id')).toBe('oaiapp_test');
    expect(tokenReq.get('code_verifier')).toBeTruthy();
    expect(tokenReq.get('resource')).toBe('https://api.openai.com/v1');
    expect(tokenReq.has('client_secret')).toBe(false);
    const credFile = path.join(home, 'cfg', 'credentials.json');
    const saved = JSON.parse(fs.readFileSync(credFile, 'utf8'));
    expect(saved).toMatchObject({ clientId: 'oaiapp_test', email: 'tomas@example.com', accessToken: 'at-1' });
    if (process.platform !== 'win32') expect(fs.statSync(credFile).mode & 0o777).toBe(0o600);
    const s = await (await fetch(`${UI_ORIGIN}/connect/status?models=1`, { headers })).json();
    expect(s).toMatchObject({ signedIn: true, plan: true, email: 'tomas@example.com', defaultModel: 'gpt-6.2-sol' });
    expect(s.models).toHaveLength(1);
  });

  it('forwards plan requests with store:false, stream:true and no unsupported params, and folds the stream', async () => {
    const res = await fetch(`${UI_ORIGIN}/connect/responses`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ instructions: 'be brief', temperature: 0.9, max_output_tokens: 50, input: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: '{"tagline":"Neon ready"}', model: 'gpt-6.2-sol' });
    expect(lastResponsesBody).toMatchObject({ store: false, stream: true, model: 'gpt-6.2-sol', instructions: 'be brief\n\nsys' });
    expect(lastResponsesBody).not.toHaveProperty('temperature');
    expect(lastResponsesBody).not.toHaveProperty('max_output_tokens');
    expect((lastResponsesBody!.input as unknown[]).length).toBe(1);
  });
});
