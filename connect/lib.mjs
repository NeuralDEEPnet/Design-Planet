// AIrave Connect: pure helpers for Sign in with ChatGPT (open-source plan-usage flow).
// Spec: https://developers.openai.com/siwc (token-sharing-open-source). No third-party dependencies.
import crypto from 'node:crypto';

// Base URLs are overridable only so the end-to-end test can run against a local fake OpenAI.
const AUTH_BASE = process.env.AIRAVE_TEST_AUTH_BASE || 'https://auth.openai.com';
export const AUTH = {
  authorize: `${AUTH_BASE}/api/accounts/authorize`,
  token: `${AUTH_BASE}/api/accounts/oauth/token`,
  discovery: `${AUTH_BASE}/.well-known/openid-configuration`,
  jwks: `${AUTH_BASE}/.well-known/jwks.json`,
  issuer: process.env.AIRAVE_TEST_AUTH_BASE ? AUTH_BASE : 'https://auth.openai.com',
  resource: 'https://api.openai.com/v1',
};
export const API = process.env.AIRAVE_TEST_API_BASE || 'https://api.openai.com/v1';
export const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const APP_NAME = 'AIrave Studio';
export const FIRST_CLIENT = 'dynamic_agent_client';

/** Parameters the plan-usage route rejects; stripped before forwarding. */
export const UNSUPPORTED = ['background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata', 'moderation', 'multi_agent', 'prompt', 'prompt_cache_retention', 'safety_identifier', 'temperature', 'top_logprobs', 'top_p', 'truncation', 'user', 'previous_response_id'];

export const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function newHostId() {
  return `urn:uuid:${crypto.randomUUID()}`;
}

export function newAttempt() {
  const verifier = b64url(crypto.randomBytes(48));
  return {
    state: b64url(crypto.randomBytes(24)),
    nonce: b64url(crypto.randomBytes(24)),
    verifier,
    challenge: b64url(crypto.createHash('sha256').update(verifier).digest()),
  };
}

export function authorizeUrl({ clientId, hostId, redirectUri, attempt, loginHint, idTokenHint }) {
  const u = new URL(AUTH.authorize);
  const p = {
    client_id: clientId || FIRST_CLIENT,
    ext_agent_host_id: hostId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: SCOPES,
    resource: AUTH.resource,
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge_method: 'S256',
    code_challenge: attempt.challenge,
  };
  if (!clientId) p.agent_name_hint = APP_NAME;
  if (loginHint) p.login_hint = loginHint;
  if (idTokenHint) p.id_token_hint = idTokenHint;
  for (const [k, v] of Object.entries(p)) u.searchParams.set(k, v);
  return u.toString();
}

export const form = (obj) => new URLSearchParams(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null)).toString();

export function decodeJwt(token) {
  const [h, p, s] = String(token).split('.');
  if (!h || !p || !s) throw new Error('Malformed ID token');
  const json = (x) => JSON.parse(Buffer.from(x.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  return { header: json(h), payload: json(p), signingInput: `${h}.${p}`, signature: Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64') };
}

/** Verifies an RS256/ES256 ID token against a JWKS document plus issuer, audience, expiry and nonce. */
export function verifyIdToken(idToken, jwks, { audience, nonce, now = Date.now() / 1000, skew = 120 }) {
  const { header, payload, signingInput, signature } = decodeJwt(idToken);
  const jwk = (jwks.keys || []).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('ID token key not found in OpenAI JWKS');
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const alg = header.alg;
  let ok;
  if (alg === 'RS256') ok = crypto.verify('RSA-SHA256', Buffer.from(signingInput), key, signature);
  else if (alg === 'ES256') ok = crypto.verify('sha256', Buffer.from(signingInput), { key, dsaEncoding: 'ieee-p1363' }, signature);
  else throw new Error(`Unsupported ID token algorithm ${alg}`);
  if (!ok) throw new Error('ID token signature is invalid');
  if (payload.iss !== AUTH.issuer) throw new Error('ID token issuer mismatch');
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(audience)) throw new Error('ID token audience mismatch');
  if (typeof payload.exp !== 'number' || payload.exp + skew < now) throw new Error('ID token expired');
  if (nonce !== undefined && payload.nonce !== nonce) throw new Error('ID token nonce mismatch');
  return payload;
}

export const hasPlanScope = (scope) => String(scope || '').split(/[\s+]+/).includes(PLAN_SCOPE);

/** Applies the plan-usage request rules: store false, stream true, no unsupported params, no system-role items. */
export function sanitizeResponsesBody(body, defaultModel) {
  const out = { ...body };
  for (const k of UNSUPPORTED) delete out[k];
  if (out.text?.format) delete out.text; // json_schema output is not documented for plan usage
  if (!out.model && defaultModel) out.model = defaultModel;
  out.store = false;
  out.stream = true;
  if (Array.isArray(out.input)) {
    const systems = out.input.filter((m) => m && m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : ''));
    out.input = out.input.filter((m) => !(m && m.role === 'system'));
    if (systems.length) out.instructions = [out.instructions, ...systems].filter(Boolean).join('\n\n');
  }
  return out;
}

/** Folds a Responses SSE stream into { text, response } or throws with the upstream error code. */
export function createSseCollector() {
  let buf = '';
  let text = '';
  let completed = null;
  let failure = null;
  const handle = (event, data) => {
    if (!data || data === '[DONE]') return;
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    const type = json.type || event;
    if (type === 'response.output_text.delta' && typeof json.delta === 'string') text += json.delta;
    else if (type === 'response.completed') completed = json.response || json;
    else if (type === 'response.failed' || type === 'response.incomplete' || type === 'error') {
      const err = json.response?.error || json.error || json;
      failure = { code: err?.code || type, message: err?.message || json.response?.incomplete_details?.reason || type };
    }
  };
  return {
    push(chunk) {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let event = '';
        const data = [];
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        }
        handle(event, data.join('\n'));
      }
    },
    finish() {
      if (buf.trim()) this.push('\n\n');
      if (failure) {
        const e = new Error(failure.message);
        e.code = failure.code;
        throw e;
      }
      if (!completed) {
        const e = new Error('The stream ended before response.completed');
        e.code = 'stream_incomplete';
        throw e;
      }
      if (!text && Array.isArray(completed.output)) {
        for (const item of completed.output) for (const c of item.content || []) if (c.type === 'output_text') text += c.text || '';
      }
      return { text, response: completed };
    },
  };
}

/** Friendly status for the plan-usage error codes OpenAI documents. */
export function planErrorStatus(code) {
  switch (code) {
    case 'subscription_sharing_usage_limit_exceeded': return { status: 429, kind: 'quota', hint: 'ChatGPT plan usage limit reached. See ChatGPT Settings > Usage.' };
    case 'subscription_sharing_usage_unavailable': return { status: 503, kind: 'server', hint: 'ChatGPT could not check plan usage. Try again shortly.' };
    case 'subscription_sharing_user_not_eligible': return { status: 403, kind: 'auth', hint: 'This ChatGPT account or workspace cannot share plan usage (Go, Plus or Pro required).' };
    case 'subscription_sharing_invalid_user': return { status: 401, kind: 'auth', hint: 'ChatGPT session expired. Sign in with ChatGPT again.' };
    case 'subscription_sharing_unsupported_capability': return { status: 400, kind: 'unknown', hint: 'ChatGPT plan usage does not support part of this request.' };
    default: return { status: 502, kind: 'unknown', hint: '' };
  }
}

/** Blocks other websites and DNS-rebinding from using the local plan proxy. */
export function isTrustedRequest(headers, uiOrigin) {
  const host = headers.host;
  const expectedHost = new URL(uiOrigin).host;
  if (host !== expectedHost) return false;
  const origin = headers.origin;
  if (origin && origin !== uiOrigin) return false;
  const site = headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  return true;
}

export function pickDefaultModel(models, preferred = ['gpt-6.2-sol', 'gpt-6.2-astra']) {
  const slugs = models.map((m) => m.slug);
  return preferred.find((p) => slugs.includes(p)) || slugs[0] || null;
}
