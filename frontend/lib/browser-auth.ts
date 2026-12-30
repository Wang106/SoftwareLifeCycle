import {parseImpactCorrectionCommand} from './impact-correction-transport';
import {executeImpactCorrectionCommand} from './browser-session';
import {parseImpactWithdrawalCommand} from './impact-withdrawal-transport';
import {executeImpactWithdrawalCommand} from './browser-session';
import {parseReleaseDecisionSupersessionCommand} from './release-decision-supersession-transport';
import {executeReleaseDecisionSupersessionCommand} from './browser-session';
import {parseReleaseChainRevocationCommand} from './release-chain-revocation-transport';
import {executeReleaseChainRevocationCommand} from './browser-session';
import {parseAcceptanceCorrectionCommand} from './acceptance-correction-transport';
import {executeAcceptanceCorrectionCommand} from './browser-session';
import {parseEvidenceCommand} from './evidence-command-transport';
import {parseResourceCommand} from './resource-command-transport';
import { parseProductionCommand } from './production-command-transport';
import { parseDistributionCommand } from './distribution-command-transport';
import { parseGovernanceCommand } from './governance-command-transport';
import 'server-only';
import { parseFirstCommand } from './first-command-transport';
import { parsePrincipalStatusCommand } from './principal-status-transport';
import { prepareRegistration, type RegistrationInput, type RegistrationReview } from './admin-registration-draft';
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose';
import { SESSION_COOKIE, sessionConfig, sessionCookie, clearSessionCookie, sealCookie,
  openCookie, establishSession, resolveSession, revokeSession, submitGrantStatus, submitAdminRegistration, submitPrincipalStatus, executeFirstCommand, executeGovernanceCommand, executeDistributionCommand, executeProductionCommand, executeResourceCommand, executeEvidenceCommand,
  type GrantStatusCommand, type SessionConfig } from './browser-session';

export const LOGIN_COOKIE = '__Host-slc_login';
const LOGIN_AGE = 300;
type Environment = Record<string, string | undefined>;
export type AuthConfig = Readonly<{
  session: SessionConfig; issuer: string; audience: string; clientId: string;
  authorization: string; token: string; jwks: string; scope: string;
  clientAuth: 'none' | 'client_secret_basic'; secret: string;
}>;
type LoginTransaction = { v: 1; binding: string; issued: number; expires: number;
  state: string; nonce: string; verifier: string };
export type AuthOperation = 'login' | 'callback' | 'session' | 'logout';
const encoder = new TextEncoder();
function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function random() { return base64url(crypto.getRandomValues(new Uint8Array(32))); }
function equal(left: string, right: string) {
  const a = encoder.encode(left), b = encoder.encode(right);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
}
function setting(value: string | undefined, max = 2048): string {
  if (!value || value.length > max || /[\x00-\x20\x7f]/.test(value)) throw new Error('invalid_auth_configuration');
  return value;
}
function https(value: string | undefined): string {
  const raw = setting(value), url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('invalid_auth_endpoint');
  // Issuer matching is exact, including a configured trailing slash.
  if (url.href !== raw && url.origin !== raw) throw new Error('noncanonical_auth_endpoint');
  return raw;
}
export async function authConfig(env: Environment): Promise<AuthConfig | null> {
  if (!env.BROWSER_OIDC_MODE || env.BROWSER_OIDC_MODE === 'disabled') return null;
  if (env.BROWSER_OIDC_MODE !== 'code') throw new Error('invalid_auth_mode');
  const issuer = https(env.OIDC_ISSUER_URL), audience = setting(env.OIDC_AUDIENCE);
  const clientId = setting(env.OIDC_CLIENT_ID, 256);
  const authorization = https(env.OIDC_AUTHORIZATION_URL), token = https(env.OIDC_TOKEN_URL), jwks = https(env.OIDC_JWKS_URL);
  const scope = env.OIDC_SCOPE || 'openid';
  if (scope.length > 1024 || !/^\S+( \S+)*$/.test(scope) || !scope.split(' ').includes('openid') ||
      scope.split(' ').includes('offline_access') || !/^[A-Za-z0-9_:/. -]+$/.test(scope)) throw new Error('invalid_auth_scope');
  const clientAuth = env.OIDC_CLIENT_AUTH || 'none';
  if (clientAuth !== 'none' && clientAuth !== 'client_secret_basic') throw new Error('invalid_client_auth');
  const secret = env.OIDC_CLIENT_SECRET || '';
  if (clientAuth === 'client_secret_basic') setting(secret);
  else if (secret) throw new Error('unexpected_client_secret');
  const binding = JSON.stringify([issuer, audience, clientId, authorization, token, jwks, scope, clientAuth, secret]);
  const session = await sessionConfig(env, binding);
  if (!session) throw new Error('session_configuration_required');
  return Object.freeze({ session, issuer, audience, clientId, authorization, token, jwks, scope, clientAuth, secret });
}
const privateHeaders = {
  'Cache-Control': 'private, no-store', Pragma: 'no-cache', Vary: 'Cookie',
  'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
};
function json(error: string, status: number) { return Response.json({ error }, { status, headers: privateHeaders }); }
function redirect(url: string) { return new Response(null, { status: 303, headers: { ...privateHeaders, Location: url } }); }
function setCookie(response: Response, cookie: ReturnType<typeof sessionCookie>) {
  response.headers.append('Set-Cookie', `${cookie.name}=${cookie.value}; Path=/; Max-Age=${cookie.maxAge}; HttpOnly; Secure; SameSite=Lax; Priority=High`);
}
function loginCookie(value = '', maxAge = 0) { return { ...sessionCookie(value, maxAge), name: LOGIN_COOKIE }; }
function readCookie(request: Request, name: string): string | undefined {
  const cookies = (request.headers.get('cookie') || '').split(';').map(part => part.trim());
  const matches = cookies.filter(part => part.startsWith(`${name}=`));
  // Never select one of two conflicting cookie values.
  return matches.length === 1 ? matches[0].slice(name.length + 1) : undefined;
}
function sameOrigin(request: Request, config: AuthConfig): boolean {
  const site = request.headers.get('sec-fetch-site');
  return new URL(request.url).origin === config.session.origin && request.headers.get('origin') === config.session.origin &&
    (!site || site === 'same-origin' || site === 'none');
}
async function fetchJson(fetcher: typeof fetch, url: string, options: RequestInit, limit = 32768): Promise<unknown> {
  const response = await fetcher(url, { ...options, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000) });
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || '';
  if (!response.ok || (contentType !== 'application/json' && !contentType.endsWith('+json')) ||
      Number(response.headers.get('content-length') || '0') > limit) {
    await response.body?.cancel(); throw new Error('invalid_auth_response');
  }
  const reader = response.body?.getReader(); if (!reader) throw new Error('missing_auth_response');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.length;
      if (size > limit) { await reader.cancel(); throw new Error('auth_response_too_large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
async function readTransaction(config: AuthConfig, value: string | undefined, now: number): Promise<LoginTransaction | null> {
  const tx = await openCookie(config.session, LOGIN_COOKIE, value) as LoginTransaction | null;
  if (!tx || tx.v !== 1 || tx.binding !== config.session.binding || !Number.isSafeInteger(tx.issued) ||
      !Number.isSafeInteger(tx.expires) || tx.issued > now || tx.expires <= now || tx.expires - tx.issued !== LOGIN_AGE ||
      ![tx.state, tx.nonce, tx.verifier].every(value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value))) return null;
  return tx;
}
async function startLogin(config: AuthConfig, now: number): Promise<Response> {
  const tx: LoginTransaction = { v: 1, binding: config.session.binding, issued: now, expires: now + LOGIN_AGE,
    state: random(), nonce: random(), verifier: random() };
  const value = await sealCookie(config.session, LOGIN_COOKIE, tx); if (!value) return json('login_failed', 401);
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(tx.verifier))));
  const url = new URL(config.authorization);
  const params = { response_type: 'code', response_mode: 'query', client_id: config.clientId,
    redirect_uri: `${config.session.origin}/auth/callback`, scope: config.scope, state: tx.state,
    nonce: tx.nonce, code_challenge: challenge, code_challenge_method: 'S256' };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = redirect(url.href); setCookie(response, loginCookie(value, LOGIN_AGE)); return response;
}
async function halfHash(value: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  return base64url(digest.slice(0, digest.length / 2));
}
function formEncode(value: string) { return new URLSearchParams({ v: value }).toString().slice(2); }
async function completeLogin(request: Request, config: AuthConfig, fetcher: typeof fetch, now: number): Promise<Response> {
  const url = new URL(request.url), query = url.searchParams;
  const allowed = new Set(['code', 'state', 'iss', 'session_state', 'error', 'error_description', 'error_uri']);
  if (request.url.length > 8192 || [...query.keys()].some(key => !allowed.has(key) || query.getAll(key).length !== 1) ||
      url.origin !== config.session.origin) return json('invalid_callback', 400);
  const tx = await readTransaction(config, readCookie(request, LOGIN_COOKIE), now);
  const state = query.get('state'), code = query.get('code');
  if (!tx || !state || state.length !== 43 || !equal(state, tx.state) ||
      (query.has('iss') && query.get('iss') !== config.issuer)) return json('invalid_callback', 400);
  if (query.has('error')) return json('login_failed', 401);
  if (!code || code.length > 4096 || /[\x00-\x20\x7f]/.test(code)) return json('invalid_callback', 400);
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: `${config.session.origin}/auth/callback`,
    client_id: config.clientId, code_verifier: tx.verifier });
  const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' };
  if (config.clientAuth === 'client_secret_basic') headers.Authorization = `Basic ${btoa(`${formEncode(config.clientId)}:${formEncode(config.secret)}`)}`;
  const tokens = await fetchJson(fetcher, config.token, { method: 'POST', headers, body }) as Record<string, unknown>;
  if (!tokens || typeof tokens.access_token !== 'string' || tokens.access_token.length > 2400 ||
      typeof tokens.id_token !== 'string' || tokens.id_token.length > 16384 ||
      typeof tokens.token_type !== 'string' || tokens.token_type.toLowerCase() !== 'bearer' ||
      (tokens.expires_in !== undefined && (!Number.isSafeInteger(tokens.expires_in) || (tokens.expires_in as number) <= 0))) return json('login_failed', 401);
  const jwks = await fetchJson(fetcher, config.jwks, { headers: { Accept: 'application/jwk-set+json, application/json' } }, 65536) as JSONWebKeySet;
  if (!jwks || !Array.isArray(jwks.keys) || jwks.keys.length < 1 || jwks.keys.length > 64) return json('login_failed', 401);
  const keys = createLocalJWKSet(jwks);
  const common = { issuer: config.issuer, algorithms: ['RS256'], currentDate: new Date(now * 1000), clockTolerance: 0,
    requiredClaims: ['iss', 'aud', 'sub', 'iat', 'exp'] };
  const id = (await jwtVerify(tokens.id_token, keys, { ...common, audience: config.clientId, maxTokenAge: 600,
    requiredClaims: [...common.requiredClaims, 'nonce'] })).payload;
  const access = (await jwtVerify(tokens.access_token, keys, { ...common, audience: config.audience })).payload;
  if (typeof id.sub !== 'string' || !id.sub.trim() || id.sub.length > 500 || access.sub !== id.sub ||
      typeof id.nonce !== 'string' || !equal(id.nonce, tx.nonce) ||
      !Number.isSafeInteger(id.iat) || id.iat! < tx.issued - 60 || id.iat! > now ||
      !Number.isSafeInteger(access.iat) || access.iat! > now || !Number.isSafeInteger(access.exp) ||
      (Array.isArray(id.aud) && id.aud.length > 1 && id.azp !== config.clientId) ||
      (id.azp !== undefined && id.azp !== config.clientId) || (access.azp !== undefined && access.azp !== config.clientId) ||
      (id.at_hash !== undefined && (typeof id.at_hash !== 'string' || !equal(id.at_hash, await halfHash(tokens.access_token)))) ||
      (id.c_hash !== undefined && (typeof id.c_hash !== 'string' || !equal(id.c_hash, await halfHash(code))))) return json('login_failed', 401);
  const expires = Math.min(access.exp!, id.exp!, tokens.expires_in === undefined ? Infinity : now + (tokens.expires_in as number));
  // Do not spend network time as usable cookie lifetime.
  const completedAt = Math.max(now, Math.floor(Date.now() / 1000));
  if (completedAt >= tx.expires) return json('login_failed', 401);
  const session = await establishSession(config.session, tokens.access_token, expires, fetcher, completedAt);
  if (!session) return json('login_failed', 401);
  const response = redirect(`${config.session.origin}/account`); setCookie(response, session.cookie); return response;
}
export async function handleAuth(request: Request, operation: AuthOperation, env: Environment,
  fetcher: typeof fetch = fetch): Promise<Response> {
  const expected = operation === 'login' || operation === 'logout' ? 'POST' : 'GET';
  if (request.method !== expected) { const response = json('method_not_allowed', 405); response.headers.set('Allow', expected); return response; }
  let response: Response;
  let configuration: AuthConfig | null = null;
  try {
    const config = configuration = await authConfig(env);
    if (!config) response = json('login_not_configured', 503);
    else if ((operation === 'login' || operation === 'logout') && !sameOrigin(request, config)) response = json('invalid_origin', 403);
    else if (operation === 'login') response = await startLogin(config, Math.floor(Date.now() / 1000));
    else if (operation === 'callback') response = await completeLogin(request, config, fetcher, Math.floor(Date.now() / 1000));
    else if (operation === 'logout') {
      if (!await revokeSession(config.session, readCookie(request, SESSION_COOKIE), fetcher)) response = json('logout_unavailable', 503);
      else { response = redirect(`${config.session.origin}/account`); setCookie(response, clearSessionCookie()); setCookie(response, loginCookie()); }
    } else {
      if (new URL(request.url).origin !== config.session.origin) response = json('invalid_origin', 403);
      else {
        const identity = await resolveSession(config.session, readCookie(request, SESSION_COOKIE), fetcher);
        response = identity ? Response.json(identity, { headers: privateHeaders }) : json('session_required', 401);
        if (!identity) setCookie(response, clearSessionCookie());
      }
    }
  } catch { response = json('login_failed', 401); }
  // Browser errors return to the translated account page without provider text/code.
  if (operation === 'callback' && response.status >= 400 && configuration && request.headers.get('accept')?.includes('text/html')) {
    response = redirect(`${configuration.session.origin}/account?auth=failed`);
  }
  if (operation === 'logout' && response.status === 503 && configuration && request.headers.get('accept')?.includes('text/html')) {
    response = redirect(`${configuration.session.origin}/account?auth=logout_failed`);
  }
  // Consume the browser's pending cookie on every callback, including errors.
  // Authorization code one-use is enforced by the provider; no refresh tokens are retained.
  if (operation === 'callback') setCookie(response, loginCookie());
  return response;
}


export function grantSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.GRANT_STATUS_SUBMISSION_MODE === 'enabled' && !!config &&
    env.GRANT_STATUS_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.GRANT_STATUS_APPROVED_APP_ORIGIN === config.session.origin;
}

// Default-disabled proxy; the controlled UI uses the same configuration gate.
export async function handleGrantStatus(request: Request, env: Environment, fetcher: typeof fetch = fetch): Promise<Response> {
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.GRANT_STATUS_SUBMISSION_MODE !== 'enabled') return json('grant_submission_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('grant_submission_disabled', 503); }
  if (!config || !grantSubmissionConfigured(env, config)) return json('grant_submission_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  let value: unknown;
  const reader = request.body?.getReader();
  if (!reader) return json('invalid_request', 400);
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return json('invalid_request', 400);
  const data = value as Record<string, unknown>;
  const fields = ['scope', 'grant_id', 'event_no', 'expected_status', 'status', 'reason'];
  if (Object.keys(data).length !== fields.length || !fields.every(key => Object.prototype.hasOwnProperty.call(data, key)) ||
      !['GLOBAL', 'PROJECT', 'SOFTWARE'].includes(data.scope as string) ||
      typeof data.grant_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.grant_id) ||
      typeof data.event_no !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,49}$/.test(data.event_no) ||
      !['ACTIVE', 'SUSPENDED'].includes(data.expected_status as string) ||
      !['ACTIVE', 'SUSPENDED'].includes(data.status as string) || data.status === data.expected_status ||
      typeof data.reason !== 'string' || Array.from(data.reason.trim()).length < 5 ||
      Array.from(data.reason.trim()).length > 500 || /[\u0000-\u001f\u007f]/.test(data.reason))
    return json('invalid_request', 400);
  const command = { ...data, grant_id: data.grant_id.toLowerCase(), reason: data.reason.trim() } as GrantStatusCommand;
  const result = await submitGrantStatus(config.session, readCookie(request, SESSION_COOKIE), command, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}

export function registrationSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.ADMIN_REGISTRATION_SUBMISSION_MODE === 'enabled' && !!config &&
    env.ADMIN_REGISTRATION_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.ADMIN_REGISTRATION_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleAdminRegistration(request: Request, env: Environment,
  fetcher: typeof fetch = fetch): Promise<Response> {
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.ADMIN_REGISTRATION_SUBMISSION_MODE !== 'enabled') return json('registration_submission_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('registration_submission_disabled', 503); }
  if (!registrationSubmissionConfigured(env, config) || !config) return json('registration_submission_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let review: RegistrationReview;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    review = prepareRegistration(value as RegistrationInput);
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const result = await submitAdminRegistration(config.session, readCookie(request, SESSION_COOKIE), review, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}


export function principalSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.PRINCIPAL_STATUS_SUBMISSION_MODE === 'enabled' && !!config &&
    env.PRINCIPAL_STATUS_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.PRINCIPAL_STATUS_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handlePrincipalStatus(request: Request, env: Environment,
  fetcher: typeof fetch = fetch): Promise<Response> {
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.PRINCIPAL_STATUS_SUBMISSION_MODE !== 'enabled') return json('principal_submission_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('principal_submission_disabled', 503); }
  if (!config || !principalSubmissionConfigured(env, config)) return json('principal_submission_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let value: unknown;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const command = parsePrincipalStatusCommand(value);
  if (!command) return json('invalid_request', 400);
  const result = await submitPrincipalStatus(config.session, readCookie(request, SESSION_COOKIE), command, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}


export function firstSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.FIRST_COMMAND_SUBMISSION_MODE === 'enabled' && !!config &&
    env.FIRST_COMMAND_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.FIRST_COMMAND_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleFirstCommand(request: Request, env: Environment,
  mode: 'submit' | 'recover', fetcher: typeof fetch = fetch): Promise<Response> {
  if (!['submit', 'recover'].includes(mode)) return json('invalid_request', 400);
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.FIRST_COMMAND_SUBMISSION_MODE !== 'enabled') return json('first_submission_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('first_submission_disabled', 503); }
  if (!config || !firstSubmissionConfigured(env, config)) return json('first_submission_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let value: unknown;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const command = parseFirstCommand(value);
  if (!command) return json('invalid_request', 400);
  const result = await executeFirstCommand(config.session, readCookie(request, SESSION_COOKIE), command, mode, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}



export function governanceSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.GOVERNANCE_COMMAND_SUBMISSION_MODE === 'enabled' && !!config &&
    env.GOVERNANCE_COMMAND_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.GOVERNANCE_COMMAND_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleGovernanceCommand(request: Request, env: Environment,
  mode: 'submit' | 'recover', fetcher: typeof fetch = fetch): Promise<Response> {
  if (!['submit', 'recover'].includes(mode)) return json('invalid_request', 400);
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.GOVERNANCE_COMMAND_SUBMISSION_MODE !== 'enabled') return json('governance_submission_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('governance_submission_disabled', 503); }
  if (!config || !governanceSubmissionConfigured(env, config)) return json('governance_submission_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let value: unknown;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const command = parseGovernanceCommand(value);
  if (!command) return json('invalid_request', 400);
  const result = await executeGovernanceCommand(config.session, readCookie(request, SESSION_COOKIE), command, mode, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}



export function distributionSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.DISTRIBUTION_COMMAND_SUBMISSION_MODE === 'enabled' && !!config &&
    env.DISTRIBUTION_COMMAND_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.DISTRIBUTION_COMMAND_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleDistributionCommand(request: Request, env: Environment,
  mode: 'submit' | 'recover', fetcher: typeof fetch = fetch): Promise<Response> {
  if (!['submit', 'recover'].includes(mode)) return json('invalid_request', 400);
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.DISTRIBUTION_COMMAND_SUBMISSION_MODE !== 'enabled') return json('distribution_submission_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('distribution_submission_disabled', 503); }
  if (!config || !distributionSubmissionConfigured(env, config)) return json('distribution_submission_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let value: unknown;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const command = parseDistributionCommand(value);
  if (!command) return json('invalid_request', 400);
  const result = await executeDistributionCommand(config.session, readCookie(request, SESSION_COOKIE), command, mode, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}



export function productionSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.PRODUCTION_COMMAND_SUBMISSION_MODE === 'enabled' && !!config &&
    env.PRODUCTION_COMMAND_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.PRODUCTION_COMMAND_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleProductionCommand(request: Request, env: Environment,
  mode: 'submit' | 'recover', fetcher: typeof fetch = fetch): Promise<Response> {
  if (!['submit', 'recover'].includes(mode)) return json('invalid_request', 400);
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.PRODUCTION_COMMAND_SUBMISSION_MODE !== 'enabled') return json('production_submission_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('production_submission_disabled', 503); }
  if (!config || !productionSubmissionConfigured(env, config)) return json('production_submission_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let value: unknown;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const command = parseProductionCommand(value);
  if (!command) return json('invalid_request', 400);
  const result = await executeProductionCommand(config.session, readCookie(request, SESSION_COOKIE), command, mode, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}



export function resourceSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.RESOURCE_COMMAND_SUBMISSION_MODE === 'enabled' && !!config &&
    env.RESOURCE_COMMAND_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.RESOURCE_COMMAND_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleResourceCommand(request: Request, env: Environment,
  mode: 'submit' | 'recover', fetcher: typeof fetch = fetch): Promise<Response> {
  if (!['submit', 'recover'].includes(mode)) return json('invalid_request', 400);
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.RESOURCE_COMMAND_SUBMISSION_MODE !== 'enabled') return json('resource_submission_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('resource_submission_disabled', 503); }
  if (!config || !resourceSubmissionConfigured(env, config)) return json('resource_submission_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let value: unknown;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const command = parseResourceCommand(value);
  if (!command) return json('invalid_request', 400);
  const result = await executeResourceCommand(config.session, readCookie(request, SESSION_COOKIE), command, mode, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}



export function evidenceSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.EVIDENCE_COMMAND_SUBMISSION_MODE === 'enabled' && !!config &&
    env.EVIDENCE_COMMAND_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.EVIDENCE_COMMAND_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleEvidenceCommand(request: Request, env: Environment,
  mode: 'submit' | 'recover', fetcher: typeof fetch = fetch): Promise<Response> {
  if (!['submit', 'recover'].includes(mode)) return json('invalid_request', 400);
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.EVIDENCE_COMMAND_SUBMISSION_MODE !== 'enabled') return json('evidence_submission_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('evidence_submission_disabled', 503); }
  if (!config || !evidenceSubmissionConfigured(env, config)) return json('evidence_submission_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let value: unknown;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const command = parseEvidenceCommand(value);
  if (!command) return json('invalid_request', 400);
  const result = await executeEvidenceCommand(config.session, readCookie(request, SESSION_COOKIE), command, mode, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}

export function acceptanceCorrectionSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.ACCEPTANCE_CORRECTION_SUBMISSION_MODE === 'enabled' && !!config &&
    env.ACCEPTANCE_CORRECTION_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.ACCEPTANCE_CORRECTION_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleAcceptanceCorrection(request: Request, env: Environment,
  mode: 'submit' | 'recover', fetcher: typeof fetch = fetch): Promise<Response> {
  if (!['submit', 'recover'].includes(mode)) return json('invalid_request', 400);
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.ACCEPTANCE_CORRECTION_SUBMISSION_MODE !== 'enabled') return json('acceptance_correction_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('acceptance_correction_disabled', 503); }
  if (!config || !acceptanceCorrectionSubmissionConfigured(env, config)) return json('acceptance_correction_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let value: unknown;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const command = parseAcceptanceCorrectionCommand(value);
  if (!command) return json('invalid_request', 400);
  const result = await executeAcceptanceCorrectionCommand(config.session, readCookie(request, SESSION_COOKIE), command, mode, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}

export function impactCorrectionSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.IMPACT_CORRECTION_SUBMISSION_MODE === 'enabled' && !!config &&
    env.IMPACT_CORRECTION_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.IMPACT_CORRECTION_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleImpactCorrection(request: Request, env: Environment,
  mode: 'submit' | 'recover', fetcher: typeof fetch = fetch): Promise<Response> {
  if (!['submit', 'recover'].includes(mode)) return json('invalid_request', 400);
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.IMPACT_CORRECTION_SUBMISSION_MODE !== 'enabled') return json('impact_correction_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('impact_correction_disabled', 503); }
  if (!config || !impactCorrectionSubmissionConfigured(env, config)) return json('impact_correction_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let value: unknown;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const command = parseImpactCorrectionCommand(value);
  if (!command) return json('invalid_request', 400);
  const result = await executeImpactCorrectionCommand(config.session, readCookie(request, SESSION_COOKIE), command, mode, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}

export function impactWithdrawalSubmissionConfigured(env: Environment, config: AuthConfig | null): boolean {
  return env.IMPACT_WITHDRAWAL_SUBMISSION_MODE === 'enabled' && !!config &&
    env.IMPACT_WITHDRAWAL_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.IMPACT_WITHDRAWAL_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleImpactWithdrawal(request: Request, env: Environment,
  mode: 'submit' | 'recover', fetcher: typeof fetch = fetch): Promise<Response> {
  if (!['submit', 'recover'].includes(mode)) return json('invalid_request', 400);
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.IMPACT_WITHDRAWAL_SUBMISSION_MODE !== 'enabled') return json('impact_withdrawal_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('impact_withdrawal_disabled', 503); }
  if (!config || !impactWithdrawalSubmissionConfigured(env, config)) return json('impact_withdrawal_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large',413);
  const reader=request.body?.getReader();if(!reader)return json('invalid_request',400);let value:unknown;
  try { const chunks:Uint8Array[]=[];let size=0;for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>8192){await reader.cancel();return json('request_too_large',413);}chunks.push(part.value);}const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); }
  catch{return json('invalid_request',400);}finally{reader.releaseLock();}
  const command=parseImpactWithdrawalCommand(value);if(!command)return json('invalid_request',400);
  const result=await executeImpactWithdrawalCommand(config.session,readCookie(request,SESSION_COOKIE),command,mode,fetcher);
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

export function releaseDecisionSupersessionSubmissionConfigured(env:Environment,config:AuthConfig|null):boolean{
  return env.RELEASE_DECISION_SUPERSESSION_SUBMISSION_MODE==='enabled'&&!!config&&
    env.RELEASE_DECISION_SUPERSESSION_APPROVED_API_BASE_URL===config.session.apiBase&&
    env.RELEASE_DECISION_SUPERSESSION_APPROVED_APP_ORIGIN===config.session.origin;
}
export async function handleReleaseDecisionSupersession(request:Request,env:Environment,
  mode:'submit'|'recover',fetcher:typeof fetch=fetch):Promise<Response>{
  if(!['submit','recover'].includes(mode))return json('invalid_request',400);
  if(request.method!=='POST'){const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response;}
  if(env.RELEASE_DECISION_SUPERSESSION_SUBMISSION_MODE!=='enabled')return json('release_decision_supersession_disabled',503);
  let config:AuthConfig|null;
  try{config=await authConfig(env);}catch{return json('release_decision_supersession_disabled',503);}
  if(!config||!releaseDecisionSupersessionSubmissionConfigured(env,config))return json('release_decision_supersession_disabled',503);
  if(!sameOrigin(request,config))return json('cross_origin_request',403);
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return json('json_required',415);
  if(Number(request.headers.get('content-length')||'0')>8192)return json('request_too_large',413);
  const reader=request.body?.getReader();if(!reader)return json('invalid_request',400);let value:unknown;
  try{const chunks:Uint8Array[]=[];let size=0;for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;
      if(size>8192){await reader.cancel();return json('request_too_large',413);}chunks.push(part.value);}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{return json('invalid_request',400);}finally{reader.releaseLock();}
  const command=parseReleaseDecisionSupersessionCommand(value);if(!command)return json('invalid_request',400);
  const result=await executeReleaseDecisionSupersessionCommand(config.session,readCookie(request,SESSION_COOKIE),command,mode,fetcher);
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

export function releaseChainRevocationSubmissionConfigured(env:Environment,config:AuthConfig|null):boolean{
  return env.RELEASE_CHAIN_REVOCATION_SUBMISSION_MODE==='enabled'&&!!config&&
    env.RELEASE_CHAIN_REVOCATION_APPROVED_API_BASE_URL===config.session.apiBase&&
    env.RELEASE_CHAIN_REVOCATION_APPROVED_APP_ORIGIN===config.session.origin;
}
export async function handleReleaseChainRevocation(request:Request,env:Environment,
  mode:'submit'|'recover',fetcher:typeof fetch=fetch):Promise<Response>{
  if(!['submit','recover'].includes(mode))return json('invalid_request',400);
  if(request.method!=='POST'){const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response;}
  if(env.RELEASE_CHAIN_REVOCATION_SUBMISSION_MODE!=='enabled')return json('release_chain_revocation_disabled',503);
  let config:AuthConfig|null;
  try{config=await authConfig(env);}catch{return json('release_chain_revocation_disabled',503);}
  if(!config||!releaseChainRevocationSubmissionConfigured(env,config))return json('release_chain_revocation_disabled',503);
  if(!sameOrigin(request,config))return json('cross_origin_request',403);
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return json('json_required',415);
  const limit=24576;
  if(Number(request.headers.get('content-length')||'0')>limit)return json('request_too_large',413);
  const reader=request.body?.getReader();if(!reader)return json('invalid_request',400);let value:unknown;
  try{const chunks:Uint8Array[]=[];let size=0;for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;
      if(size>limit){await reader.cancel();return json('request_too_large',413);}chunks.push(part.value);}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{return json('invalid_request',400);}finally{reader.releaseLock();}
  const command=parseReleaseChainRevocationCommand(value);if(!command)return json('invalid_request',400);
  const result=await executeReleaseChainRevocationCommand(config.session,readCookie(request,SESSION_COOKIE),command,mode,fetcher);
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}




export function batchCorrectionSubmissionConfigured(env:Environment,config:AuthConfig|null):boolean {
  return env.BATCH_CORRECTION_SUBMISSION_MODE === 'enabled' && !!config &&
    env.BATCH_CORRECTION_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.BATCH_CORRECTION_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleBatchCorrection(request:Request,env:Environment,
  mode:'context'|'submit'|'recover',fetcher:typeof fetch=fetch):Promise<Response> {
  if (!['context','submit','recover'].includes(mode)) return json('invalid_request',400);
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.BATCH_CORRECTION_SUBMISSION_MODE !== 'enabled') return json('batch_correction_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('batch_correction_disabled',503); }
  if (!config || !batchCorrectionSubmissionConfigured(env,config)) return json('batch_correction_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>8192) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {parseBatchCorrectionTarget,parseBatchCorrectionCommand}=await import('./batch-correction-transport');
  const {readBatchCorrectionContext,executeBatchCorrectionCommand}=await import('./browser-session');
  let result:{status:number;value:unknown};
  if (mode === 'context') {
    const target=parseBatchCorrectionTarget(value);if (!target) return json('invalid_request',400);
    result=await readBatchCorrectionContext(config.session,readCookie(request,SESSION_COOKIE),target,fetcher);
  } else {
    const command=parseBatchCorrectionCommand(value);if (!command) return json('invalid_request',400);
    result=await executeBatchCorrectionCommand(config.session,readCookie(request,SESSION_COOKIE),command,mode,fetcher);
  }
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

export function changeoverCorrectionSubmissionConfigured(env:Environment,config:AuthConfig|null):boolean {
  return env.CHANGEOVER_CORRECTION_SUBMISSION_MODE === 'enabled' && !!config &&
    env.CHANGEOVER_CORRECTION_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.CHANGEOVER_CORRECTION_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleChangeoverCorrection(request:Request,env:Environment,
  mode:'context'|'submit'|'recover',fetcher:typeof fetch=fetch):Promise<Response> {
  if (!['context','submit','recover'].includes(mode)) return json('invalid_request',400);
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.CHANGEOVER_CORRECTION_SUBMISSION_MODE !== 'enabled') return json('changeover_correction_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('changeover_correction_disabled',503); }
  if (!config || !changeoverCorrectionSubmissionConfigured(env,config)) return json('changeover_correction_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>8192) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {parseChangeoverCorrectionTarget,parseChangeoverCorrectionCommand}=await import('./changeover-correction-transport');
  const {readChangeoverCorrectionContext,executeChangeoverCorrectionCommand}=await import('./browser-session');
  let result:{status:number;value:unknown};
  if (mode === 'context') {
    const target=parseChangeoverCorrectionTarget(value);if (!target) return json('invalid_request',400);
    result=await readChangeoverCorrectionContext(config.session,readCookie(request,SESSION_COOKIE),target,fetcher);
  } else {
    const command=parseChangeoverCorrectionCommand(value);if (!command) return json('invalid_request',400);
    result=await executeChangeoverCorrectionCommand(config.session,readCookie(request,SESSION_COOKIE),command,mode,fetcher);
  }
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

export async function handleAdminRegistrationRecovery(request: Request, env: Environment,
  fetcher: typeof fetch = fetch): Promise<Response> {
  if (request.method !== 'POST') {
    const response = json('method_not_allowed', 405); response.headers.set('Allow', 'POST'); return response;
  }
  if (env.ADMIN_REGISTRATION_SUBMISSION_MODE !== 'enabled') return json('registration_submission_disabled', 503);
  let config: AuthConfig | null;
  try { config = await authConfig(env); } catch { return json('registration_submission_disabled', 503); }
  if (!registrationSubmissionConfigured(env, config) || !config) return json('registration_submission_disabled', 503);
  if (!sameOrigin(request, config)) return json('cross_origin_request', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json('json_required', 415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large', 413);
  const reader = request.body?.getReader(); if (!reader) return json('invalid_request', 400);
  let review: RegistrationReview;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 8192) { await reader.cancel(); return json('request_too_large', 413); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    review = prepareRegistration(value as RegistrationInput);
  } catch { return json('invalid_request', 400); } finally { reader.releaseLock(); }
  const { scalarUnicode } = await import('./admin-registration-audit');
  if (Object.values(review.request.body).some(v => !scalarUnicode(v))) return json('invalid_request', 400);
  const { recoverAdminRegistration } = await import('./browser-session');
  const result = await recoverAdminRegistration(config.session, readCookie(request, SESSION_COOKIE), review, config.issuer, fetcher);
  return Response.json(result.value, { status: result.status, headers: privateHeaders });
}

export function authorizationApprovalSubmissionConfigured(env:Environment,config:AuthConfig|null):boolean {
  return env.AUTHORIZATION_APPROVAL_SUBMISSION_MODE === 'enabled' && !!config &&
    env.AUTHORIZATION_APPROVAL_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.AUTHORIZATION_APPROVAL_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleAuthorizationApproval(request:Request,env:Environment,
  mode:'context'|'submit'|'recover',fetcher:typeof fetch=fetch):Promise<Response> {
  if (!['context','submit','recover'].includes(mode)) return json('invalid_request',400);
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.AUTHORIZATION_APPROVAL_SUBMISSION_MODE !== 'enabled') return json('authorization_approval_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('authorization_approval_disabled',503); }
  if (!config || !authorizationApprovalSubmissionConfigured(env,config)) return json('authorization_approval_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>8192) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {parseAuthorizationApprovalTarget,parseAuthorizationApprovalCommand}=await import('./authorization-approval-transport');
  const {readAuthorizationApprovalContext,executeAuthorizationApprovalCommand}=await import('./browser-session');
  let result:{status:number;value:unknown};
  if (mode === 'context') {
    const target=parseAuthorizationApprovalTarget(value);if (!target) return json('invalid_request',400);
    result=await readAuthorizationApprovalContext(config.session,readCookie(request,SESSION_COOKIE),target,fetcher);
  } else {
    const command=parseAuthorizationApprovalCommand(value);if (!command) return json('invalid_request',400);
    result=await executeAuthorizationApprovalCommand(config.session,readCookie(request,SESSION_COOKIE),command,mode,fetcher);
  }
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

export function privateDistributionSelectionConfigured(env:Environment,config:AuthConfig|null):boolean {
  return env.PRIVATE_DISTRIBUTION_SELECTION_MODE === 'enabled' && !!config &&
    env.PRIVATE_DISTRIBUTION_SELECTION_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.PRIVATE_DISTRIBUTION_SELECTION_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handlePrivateDistributionSelection(request:Request,env:Environment,
  fetcher:typeof fetch=fetch):Promise<Response> {
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.PRIVATE_DISTRIBUTION_SELECTION_MODE !== 'enabled') return json('private_distribution_selection_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('private_distribution_selection_disabled',503); }
  if (!config || !privateDistributionSelectionConfigured(env,config)) return json('private_distribution_selection_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>8192) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {parsePrivateDistributionSelectionRequest}=await import('./private-distribution-selection');
  const input=parsePrivateDistributionSelectionRequest(value);if(!input)return json('invalid_request',400);
  const {readPrivateDistributionSelection}=await import('./browser-session');
  const result=await readPrivateDistributionSelection(config.session,readCookie(request,SESSION_COOKIE),input,fetcher);
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

export function privateEvidenceSelectionConfigured(env:Environment,config:AuthConfig|null):boolean {
  return env.PRIVATE_EVIDENCE_SELECTION_MODE === 'enabled' && !!config &&
    env.PRIVATE_EVIDENCE_SELECTION_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.PRIVATE_EVIDENCE_SELECTION_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handlePrivateEvidenceSelection(request:Request,env:Environment,
  fetcher:typeof fetch=fetch):Promise<Response> {
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.PRIVATE_EVIDENCE_SELECTION_MODE !== 'enabled') return json('private_evidence_selection_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('private_evidence_selection_disabled',503); }
  if (!config || !privateEvidenceSelectionConfigured(env,config)) return json('private_evidence_selection_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>8192) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {parsePrivateEvidenceSelectionRequest}=await import('./private-evidence-selection');
  const input=parsePrivateEvidenceSelectionRequest(value);if(!input)return json('invalid_request',400);
  const {readPrivateEvidenceSelection}=await import('./browser-session');
  const result=await readPrivateEvidenceSelection(config.session,readCookie(request,SESSION_COOKIE),input,fetcher);
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

/** Audit-only status recovery reuses the corresponding existing independent submit gate. */
export async function handleAdminStatusRecovery(request:Request,env:Environment,fetcher:typeof fetch=fetch):Promise<Response>{
 if(request.method!=='POST'){const r=json('method_not_allowed',405);r.headers.set('Allow','POST');return r;}
 let config:AuthConfig|null;try{config=await authConfig(env);}catch{return json('principal_submission_disabled',503);}
 if(!config||(!principalSubmissionConfigured(env,config)&&!grantSubmissionConfigured(env,config)))return json('principal_submission_disabled',503);
 if(!sameOrigin(request,config))return json('cross_origin_request',403);
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return json('json_required',415);
 if(Number(request.headers.get('content-length')||'0')>8192)return json('request_too_large',413);
 const reader=request.body?.getReader();if(!reader)return json('invalid_request',400);let value:unknown;
 try{const chunks:Uint8Array[]=[];let size=0;for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>8192){await reader.cancel();return json('request_too_large',413);}chunks.push(part.value);}const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return json('invalid_request',400);}finally{reader.releaseLock();}
 const {parseAdminStatusRecoveryCommand}=await import('./admin-status-recovery');const command=parseAdminStatusRecoveryCommand(value);if(!command)return json('invalid_request',400);
 if(command.kind==='PRINCIPAL'?!principalSubmissionConfigured(env,config):!grantSubmissionConfigured(env,config))return json(command.kind==='PRINCIPAL'?'principal_submission_disabled':'grant_submission_disabled',503);
 const {recoverAdminStatus}=await import('./browser-session');const result=await recoverAdminStatus(config.session,readCookie(request,SESSION_COOKIE),command,fetcher);
 return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

/** Independent opt-in; never inherited from the fourteen existing business commands. */
export function applicationReleaseCreationConfigured(env:Environment,config:AuthConfig|null):boolean {
  return env.APPLICATION_RELEASE_CREATION_MODE === 'enabled' && !!config &&
    env.APPLICATION_RELEASE_CREATION_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.APPLICATION_RELEASE_CREATION_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleApplicationReleaseCreation(request:Request,env:Environment,
  mode:'context'|'submit'|'recover'|'options',fetcher:typeof fetch=fetch):Promise<Response> {
  if (!['context','submit','recover','options'].includes(mode)) return json('invalid_request',400);
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.APPLICATION_RELEASE_CREATION_MODE !== 'enabled') return json('application_release_creation_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('application_release_creation_disabled',503); }
  if (!config || !applicationReleaseCreationConfigured(env,config)) return json('application_release_creation_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 32768) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>32768) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {parseTarget,parseCommand,parseOptionsQuery}=await import('./application-release-creation');
  const {readApplicationReleaseCreationContext,executeApplicationReleaseCreation,readApplicationReleaseOptions}=await import('./browser-session');
  let result:{status:number;value:unknown};
  if (mode === 'options') {
    const q=parseOptionsQuery(value);if(!q)return json('invalid_request',400);
    result=await readApplicationReleaseOptions(config.session,readCookie(request,SESSION_COOKIE),q,fetcher);
  } else if (mode === 'context') {
    const target=parseTarget(value);if (!target) return json('invalid_request',400);
    result=await readApplicationReleaseCreationContext(config.session,readCookie(request,SESSION_COOKIE),target,fetcher);
  } else {
    const command=parseCommand(value);if (!command) return json('invalid_request',400);
    result=await executeApplicationReleaseCreation(config.session,readCookie(request,SESSION_COOKIE),command,mode,fetcher);
  }
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

/** Independent opt-in; never inherited from the fourteen existing business commands. */
export function applicationComponentDeclarationConfigured(env:Environment,config:AuthConfig|null):boolean {
  return env.APPLICATION_COMPONENT_DECLARATION_MODE === 'enabled' && !!config &&
    env.APPLICATION_COMPONENT_DECLARATION_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.APPLICATION_COMPONENT_DECLARATION_APPROVED_APP_ORIGIN === config.session.origin;
}
export async function handleApplicationComponentDeclaration(request:Request,env:Environment,
  mode:'context'|'submit'|'recover'|'options',fetcher:typeof fetch=fetch):Promise<Response> {
  if (!['context','submit','recover','options'].includes(mode)) return json('invalid_request',400);
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.APPLICATION_COMPONENT_DECLARATION_MODE !== 'enabled') return json('application_component_declaration_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('application_component_declaration_disabled',503); }
  if (!config || !applicationComponentDeclarationConfigured(env,config)) return json('application_component_declaration_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 32768) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>32768) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {parseTarget,parseCommand,parseOptionsQuery}=await import('./application-component-declaration');
  const {readApplicationComponentDeclarationContext,executeApplicationComponentDeclaration,readApplicationComponentOptions}=await import('./browser-session');
  let result:{status:number;value:unknown};
  if (mode === 'options') {
    const q=parseOptionsQuery(value);if(!q)return json('invalid_request',400);
    result=await readApplicationComponentOptions(config.session,readCookie(request,SESSION_COOKIE),q,fetcher);
  } else if (mode === 'context') {
    const target=parseTarget(value);if (!target) return json('invalid_request',400);
    result=await readApplicationComponentDeclarationContext(config.session,readCookie(request,SESSION_COOKIE),target,fetcher);
  } else {
    const command=parseCommand(value);if (!command) return json('invalid_request',400);
    result=await executeApplicationComponentDeclaration(config.session,readCookie(request,SESSION_COOKIE),command,mode,fetcher);
  }
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

/** Dedicated upload gate; no operational defaults or shared proxy limit changes. */
export async function privateUploadGate(request:Request,env:Environment) {
 if(env.PRIVATE_UPLOAD_MODE!=='enabled')return {error:'private_upload_disabled',status:503} as const;
 let config:AuthConfig|null;try{config=await authConfig(env);}catch{return {error:'private_upload_disabled',status:503} as const;}
 if(!config||env.PRIVATE_UPLOAD_APPROVED_API_BASE_URL!==config.session.apiBase||env.PRIVATE_UPLOAD_APPROVED_APP_ORIGIN!==config.session.origin)return {error:'private_upload_disabled',status:503} as const;
 if(!sameOrigin(request,config))return {error:'cross_origin_request',status:403} as const;
 return {config:config.session,cookie:readCookie(request,SESSION_COOKIE)};
}

export function requestChainSubmissionConfigured(env:Environment,config:AuthConfig|null):boolean {
  return env.REQUEST_CHAIN_SUBMISSION_MODE === 'enabled' && !!config &&
    env.REQUEST_CHAIN_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.REQUEST_CHAIN_APPROVED_APP_ORIGIN === config.session.origin;
}

/** One proxy for the five request-chain transitions; the operation is allowlisted. */
export async function handleRequestChain(request:Request,env:Environment,
  fetcher:typeof fetch=fetch):Promise<Response> {
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.REQUEST_CHAIN_SUBMISSION_MODE !== 'enabled') return json('request_chain_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('request_chain_disabled',503); }
  if (!config || !requestChainSubmissionConfigured(env,config)) return json('request_chain_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>8192) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {executeChainCommand}=await import('./browser-session');
  const result=await executeChainCommand(config.session,readCookie(request,SESSION_COOKIE),value,fetcher);
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

export function intakeSubmissionConfigured(env:Environment,config:AuthConfig|null):boolean {
  return env.INTAKE_SUBMISSION_MODE === 'enabled' && !!config &&
    env.INTAKE_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.INTAKE_APPROVED_APP_ORIGIN === config.session.origin;
}

/** One proxy for the three intake creations; the operation is allowlisted. */
export async function handleIntake(request:Request,env:Environment,
  fetcher:typeof fetch=fetch):Promise<Response> {
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.INTAKE_SUBMISSION_MODE !== 'enabled') return json('intake_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('intake_disabled',503); }
  if (!config || !intakeSubmissionConfigured(env,config)) return json('intake_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 16384) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>16384) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {executeIntakeCommand}=await import('./browser-session');
  const result=await executeIntakeCommand(config.session,readCookie(request,SESSION_COOKIE),value,fetcher);
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

export function assemblySubmissionConfigured(env:Environment,config:AuthConfig|null):boolean {
  return env.ASSEMBLY_SUBMISSION_MODE === 'enabled' && !!config &&
    env.ASSEMBLY_APPROVED_API_BASE_URL === config.session.apiBase &&
    env.ASSEMBLY_APPROVED_APP_ORIGIN === config.session.origin;
}

/** One proxy for release assembly and the three baseline writes; the operation is allowlisted. */
export async function handleAssembly(request:Request,env:Environment,
  fetcher:typeof fetch=fetch):Promise<Response> {
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.ASSEMBLY_SUBMISSION_MODE !== 'enabled') return json('assembly_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('assembly_disabled',503); }
  if (!config || !assemblySubmissionConfigured(env,config)) return json('assembly_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  // An inline manifest may hold up to 200 items; anything larger than this is refused before parsing.
  const limit=131072;
  if (Number(request.headers.get('content-length') || '0') > limit) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>limit) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {executeAssemblyCommand}=await import('./browser-session');
  const result=await executeAssemblyCommand(config.session,readCookie(request,SESSION_COOKIE),value,fetcher);
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}

export async function handleHardwareRegistration(request:Request,env:Environment,
  fetcher:typeof fetch=fetch):Promise<Response> {
  if (request.method !== 'POST') { const response=json('method_not_allowed',405);response.headers.set('Allow','POST');return response; }
  if (env.PROJECT_HARDWARE_ASSIGNMENT_MODE !== 'enabled') return json('hardware_registration_disabled',503);
  let config:AuthConfig|null;
  try { config=await authConfig(env); } catch { return json('hardware_registration_disabled',503); }
  if (!config || !privateDistributionSelectionConfigured(env,config)) return json('hardware_registration_disabled',503);
  if (!sameOrigin(request,config)) return json('cross_origin_request',403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json('json_required',415);
  if (Number(request.headers.get('content-length') || '0') > 8192) return json('request_too_large',413);
  const reader=request.body?.getReader();if (!reader) return json('invalid_request',400);
  let value:unknown;
  try {
    const chunks:Uint8Array[]=[];let size=0;
    for (;;) { const part=await reader.read();if (part.done) break;size+=part.value.length;
      if (size>8192) { await reader.cancel();return json('request_too_large',413); } chunks.push(part.value); }
    const bytes=new Uint8Array(size);let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.length; }
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { return json('invalid_request',400); } finally { reader.releaseLock(); }
  const {registrationRequest}=await import('./browser-session');
  const result=await registrationRequest(config.session,readCookie(request,SESSION_COOKIE),value,fetcher);
  return Response.json(result.value,{status:result.status,headers:privateHeaders});
}
