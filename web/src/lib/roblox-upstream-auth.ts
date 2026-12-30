// Direct upstream Roblox authentication helper for Deblox serverless mode.
// Never bypasses CAPTCHA or anti-bot challenges. Surfaces upstream challenges
// honestly and supports .ROBLOSECURITY session token verification.

import { getDebloxConfig, resolveWispRelayUrl } from './deblox-config';
import { wispFetch } from './wisp-fetch';

export const UPSTREAM_SESSION_STORAGE_KEY = 'deblox.roblox.session';
export const UPSTREAM_COOKIE_SESSION_KEY = 'deblox.roblox.cookie';

export const ROBLOX_ENDPOINTS = Object.freeze({
  login: 'https://auth.roblox.com/v2/login',
  challengeContinue: 'https://apis.roblox.com/challenge/v1/continue',
  authenticatedUser: 'https://users.roblox.com/v1/users/authenticated',
  avatarHeadshot: 'https://thumbnails.roblox.com/v1/users/avatar-headshot',
});

export interface RobloxChallengeMetadata {
  unifiedCaptchaId?: string;
  dataExchangeBlob?: string;
  actionType?: string;
  genericChallengeId?: string;
  rememberDevice?: boolean;
  [key: string]: unknown;
}

export interface RobloxChallengeContinuation {
  challengeId: string;
  challengeType: string;
  challengeMetadata: string;
  csrfToken?: string;
}

export type UpstreamAuthSource = 'roblox-upstream' | 'roblosecurity';

export interface UpstreamRobloxSession {
  userId: number;
  name: string;
  displayName: string;
  authSource: UpstreamAuthSource;
  savedAt: number;
  wispRelayUrl: string;
}

export interface RobloxCredentialLoginInput {
  ctype?: 'Username' | 'Email' | 'PhoneNumber';
  cvalue: string;
  password: string;
  fetchImpl?: typeof fetch;
  persistCookie?: boolean;
  challengeContinuation?: RobloxChallengeContinuation;
}

export interface RobloxChallengeContinueInput {
  challengeId: string;
  challengeType: string;
  challengeMetadata: string;
  csrfToken?: string;
  fetchImpl?: typeof fetch;
}

export interface RobloxCookieLoginOptions {
  fetchImpl?: typeof fetch;
  persistCookie?: boolean;
}

export interface UpstreamAuthResult {
  ok: boolean;
  session?: UpstreamRobloxSession;
  status?: number;
  challengeRequired?: boolean;
  challengeId?: string;
  challengeType?: string;
  challengeMetadata?: RobloxChallengeMetadata | null;
  rawChallengeMetadata?: string;
  csrfToken?: string;
  message?: string;
  error?: string;
}

const CHALLENGE_MESSAGE =
  'Roblox requires an interactive verification challenge. Complete it in the verification frame below or sign in with a .ROBLOSECURITY session token.';

function getLocalStorage(): Storage | undefined {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // ignore storage access errors
  }
  return undefined;
}

function getSessionStorage(): Storage | undefined {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) return window.sessionStorage;
    if (typeof sessionStorage !== 'undefined') return sessionStorage;
  } catch {
    // ignore storage access errors
  }
  return undefined;
}

export function isServerlessMode(): boolean {
  return getDebloxConfig().mode === 'serverless';
}

export function buildWispProxyTarget(targetUrl: string, relayUrl?: string): string {
  const base = (relayUrl || resolveWispRelayUrl()).trim();
  const normalizedRelay = base.endsWith('/') ? base : `${base}/`;
  const parsed = new URL(targetUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http and https upstream URLs are allowed.');
  }
  return `${normalizedRelay}?url=${encodeURIComponent(parsed.href)}`;
}

export function resolveRobloxEndpoint(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const rel = path.startsWith('/') ? path : `/${path}`;
  return `https://www.roblox.com${rel}`;
}

export function normalizeRobloSecurityCookie(raw: string): { ok: true; token: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter a valid .ROBLOSECURITY token.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a .ROBLOSECURITY token.' };
  }
  if (/[\r\n\0]/.test(trimmed)) {
    return { ok: false, error: 'Token contains invalid control characters.' };
  }
  let token = trimmed;
  if (/^\.ROBLOSECURITY=/i.test(token)) {
    token = token.slice('.ROBLOSECURITY='.length).trim();
  }
  if (token.includes(';')) {
    token = token.split(';')[0].trim();
  }
  if (!token || /[\s\r\n\0;]/.test(token)) {
    return { ok: false, error: 'Token contains invalid whitespace or separators.' };
  }
  if (token.length < 16) {
    return { ok: false, error: 'Token is too short to be a valid .ROBLOSECURITY cookie.' };
  }
  return { ok: true, token };
}

export function saveUpstreamSession(
  session: UpstreamRobloxSession,
  cookieToken?: string,
  persistCookie = false,
): void {
  const ls = getLocalStorage();
  if (ls) {
    const clean: UpstreamRobloxSession = {
      userId: session.userId,
      name: session.name,
      displayName: session.displayName,
      authSource: session.authSource,
      savedAt: session.savedAt,
      wispRelayUrl: session.wispRelayUrl,
    };
    ls.setItem(UPSTREAM_SESSION_STORAGE_KEY, JSON.stringify(clean));
  }
  if (cookieToken) {
    const ss = getSessionStorage();
    if (ss) ss.setItem(UPSTREAM_COOKIE_SESSION_KEY, cookieToken);
    if (persistCookie && ls) {
      ls.setItem(UPSTREAM_COOKIE_SESSION_KEY, cookieToken);
    }
  }
}

export function getUpstreamSession(): UpstreamRobloxSession | null {
  try {
    const ls = getLocalStorage();
    if (!ls) return null;
    const raw = ls.getItem(UPSTREAM_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UpstreamRobloxSession> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.userId !== 'number' || !Number.isFinite(parsed.userId)) return null;
    if (typeof parsed.name !== 'string' || !parsed.name) return null;
    return {
      userId: parsed.userId,
      name: parsed.name,
      displayName: typeof parsed.displayName === 'string' && parsed.displayName ? parsed.displayName : parsed.name,
      authSource: parsed.authSource === 'roblosecurity' ? 'roblosecurity' : 'roblox-upstream',
      savedAt: typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt) ? parsed.savedAt : Date.now(),
      wispRelayUrl: typeof parsed.wispRelayUrl === 'string' ? parsed.wispRelayUrl : resolveWispRelayUrl(),
    };
  } catch {
    return null;
  }
}

export function clearUpstreamSession(): void {
  try {
    const ls = getLocalStorage();
    ls?.removeItem(UPSTREAM_SESSION_STORAGE_KEY);
    ls?.removeItem(UPSTREAM_COOKIE_SESSION_KEY);
  } catch {
    // ignore
  }
  try {
    const ss = getSessionStorage();
    ss?.removeItem(UPSTREAM_COOKIE_SESSION_KEY);
  } catch {
    // ignore
  }
}

function detectChallenge(res: Response, body: unknown): string | null {
  const chId = res.headers.get('rblx-challenge-id');
  const chType = res.headers.get('rblx-challenge-type');
  if (chId || chType) {
    return chType || 'challenge';
  }
  if (body && typeof body === 'object') {
    const rec = body as Record<string, unknown>;
    if (typeof rec.challengeId === 'string' || typeof rec.challengeType === 'string') {
      return typeof rec.challengeType === 'string' ? rec.challengeType : 'challenge';
    }
    if (Array.isArray(rec.errors)) {
      for (const item of rec.errors) {
        if (!item || typeof item !== 'object') continue;
        const err = item as Record<string, unknown>;
        const msg = typeof err.message === 'string' ? err.message.toLowerCase() : '';
        const field = typeof err.field === 'string' ? err.field.toLowerCase() : '';
        if (
          msg.includes('challenge') ||
          msg.includes('captcha') ||
          msg.includes('two step') ||
          msg.includes('2sv') ||
          field.includes('captcha')
        ) {
          return msg.includes('two step') || msg.includes('2sv') ? 'twostepverification' : 'captcha';
        }
      }
    }
  }
  return null;
}

function extractUpstreamError(body: unknown, fallback: string): string {
  if (!body || typeof body !== 'object') return fallback;
  const rec = body as Record<string, unknown>;
  if (Array.isArray(rec.errors) && rec.errors.length > 0) {
    const first = rec.errors[0];
    if (first && typeof first === 'object') {
      const f = first as Record<string, unknown>;
      if (typeof f.userFacingMessage === 'string' && f.userFacingMessage.trim()) {
        return f.userFacingMessage.trim();
      }
      if (typeof f.message === 'string' && f.message.trim()) {
        return f.message.trim();
      }
    }
  }
  if (typeof rec.message === 'string' && rec.message.trim()) return rec.message.trim();
  if (typeof rec.error === 'string' && rec.error.trim()) return rec.error.trim();
  return fallback;
}

function inferCredentialType(cvalue: string): 'Username' | 'Email' | 'PhoneNumber' {
  if (cvalue.includes('@')) return 'Email';
  if (/^\+?\d[\d\s\-()]{6,}$/.test(cvalue)) return 'PhoneNumber';
  return 'Username';
}

export function decodeChallengeMetadata(raw: string | null | undefined): RobloxChallengeMetadata | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let jsonText = trimmed;
  if (!trimmed.startsWith('{')) {
    try {
      if (typeof atob === 'function') {
        jsonText = atob(trimmed);
      } else if (typeof Buffer !== 'undefined') {
        jsonText = Buffer.from(trimmed, 'base64').toString('utf8');
      }
    } catch {
      return null;
    }
  }
  try {
    const parsed = JSON.parse(jsonText);
    return parsed && typeof parsed === 'object' ? (parsed as RobloxChallengeMetadata) : null;
  } catch {
    return null;
  }
}

export function encodeChallengeMetadata(meta: Record<string, unknown>): string {
  const json = JSON.stringify(meta);
  if (typeof btoa === 'function') {
    return btoa(json);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(json, 'utf8').toString('base64');
  }
  return json;
}

function extractRobloSecurityFromSetCookie(res: Response): string | undefined {
  const headerVal = res.headers.get('set-cookie');
  if (!headerVal) return undefined;
  const m = headerVal.match(/\.ROBLOSECURITY=([^;\r\n]+)/i);
  if (!m || !m[1]) return undefined;
  const normalized = normalizeRobloSecurityCookie(m[1]);
  return normalized.ok ? normalized.token : undefined;
}

export async function continueRobloxChallenge(
  input: RobloxChallengeContinueInput,
): Promise<{ ok: boolean; status?: number; csrfToken?: string; error?: string }> {
  const defaultFetch: typeof fetch = typeof window !== 'undefined' ? (wispFetch as typeof fetch) : fetch;
  const fetchFn = input.fetchImpl ?? defaultFetch;
  const relayUrl = resolveWispRelayUrl();

  const buildHeaders = (csrf?: string): Record<string, string> => {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Deblox-Wisp-Relay': relayUrl,
    };
    if (csrf) h['X-CSRF-Token'] = csrf;
    return h;
  };

  const payload = JSON.stringify({
    challengeId: input.challengeId,
    challengeType: input.challengeType,
    challengeMetadata: input.challengeMetadata,
  });

  let csrf = input.csrfToken;
  let res: Response;
  try {
    res = await fetchFn(ROBLOX_ENDPOINTS.challengeContinue, {
      method: 'POST',
      headers: buildHeaders(csrf),
      body: payload,
    });
    const nextCsrf = res.headers.get('x-csrf-token')?.trim() || '';
    if (res.status === 403 && nextCsrf && !res.headers.get('rblx-challenge-id')) {
      csrf = nextCsrf;
      res = await fetchFn(ROBLOX_ENDPOINTS.challengeContinue, {
        method: 'POST',
        headers: buildHeaders(csrf),
        body: payload,
      });
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network error';
    return { ok: false, error: `Could not reach apis.roblox.com (${detail}).` };
  }

  if (!res.ok) {
    const body = await res.json().catch(() => null);
    return {
      ok: false,
      status: res.status,
      csrfToken: res.headers.get('x-csrf-token')?.trim() || csrf,
      error: extractUpstreamError(body, `Roblox challenge continuation failed (HTTP ${res.status}).`),
    };
  }
  return {
    ok: true,
    status: res.status,
    csrfToken: res.headers.get('x-csrf-token')?.trim() || csrf,
  };
}

export async function loginWithRobloxCredentials(
  input: RobloxCredentialLoginInput,
): Promise<UpstreamAuthResult> {
  const cvalue = (input.cvalue || '').trim();
  const password = input.password || '';
  if (!cvalue || !password) {
    return { ok: false, error: 'Enter your Roblox username/email and password.' };
  }

  const defaultFetch: typeof fetch = typeof window !== 'undefined' ? (wispFetch as typeof fetch) : fetch;
  const fetchFn = input.fetchImpl ?? defaultFetch;
  const relayUrl = resolveWispRelayUrl();
  const ctype = input.ctype ?? inferCredentialType(cvalue);

  const buildHeaders = (csrf?: string): Record<string, string> => {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Deblox-Wisp-Relay': relayUrl,
    };
    if (csrf) {
      h['X-CSRF-Token'] = csrf;
    }
    if (input.challengeContinuation) {
      h['rblx-challenge-id'] = input.challengeContinuation.challengeId;
      h['rblx-challenge-type'] = input.challengeContinuation.challengeType;
      h['rblx-challenge-metadata'] = input.challengeContinuation.challengeMetadata;
    }
    return h;
  };

  let csrfToken = input.challengeContinuation?.csrfToken;
  let res: Response;
  try {
    res = await fetchFn(ROBLOX_ENDPOINTS.login, {
      method: 'POST',
      headers: buildHeaders(csrfToken),
      body: JSON.stringify({ ctype, cvalue, password }),
    });
    const nextCsrf = res.headers.get('x-csrf-token')?.trim() || '';
    const hasChallengeHeader = Boolean(res.headers.get('rblx-challenge-id'));
    if (res.status === 403 && nextCsrf && !hasChallengeHeader) {
      csrfToken = nextCsrf;
      res = await fetchFn(ROBLOX_ENDPOINTS.login, {
        method: 'POST',
        headers: buildHeaders(csrfToken),
        body: JSON.stringify({ ctype, cvalue, password }),
      });
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network error';
    return {
      ok: false,
      error: `Could not reach auth.roblox.com (${detail}). Check your Wisp relay (${relayUrl}) or sign in with a .ROBLOSECURITY session token.`,
    };
  }

  const finalCsrf = res.headers.get('x-csrf-token')?.trim() || csrfToken;
  const challengeId = res.headers.get('rblx-challenge-id')?.trim() || undefined;
  const rawChallengeMetadata = res.headers.get('rblx-challenge-metadata')?.trim() || undefined;
  const challengeMetadata = decodeChallengeMetadata(rawChallengeMetadata);

  const body = await res.json().catch(() => null);
  const challengeType = detectChallenge(res, body);
  if (challengeType || (res.status === 403 && !body)) {
    return {
      ok: false,
      status: res.status,
      challengeRequired: true,
      challengeId,
      challengeType: challengeType || 'interactive',
      challengeMetadata,
      rawChallengeMetadata,
      csrfToken: finalCsrf,
      message: CHALLENGE_MESSAGE,
      error: CHALLENGE_MESSAGE,
    };
  }

  if (res.status === 403) {
    const msg = extractUpstreamError(body, '');
    if (!msg || /challenge|captcha|token|xsrf/i.test(msg)) {
      return {
        ok: false,
        status: res.status,
        challengeRequired: true,
        challengeId,
        challengeType: 'challenge',
        challengeMetadata,
        rawChallengeMetadata,
        csrfToken: finalCsrf,
        message: CHALLENGE_MESSAGE,
        error: CHALLENGE_MESSAGE,
      };
    }
    return { ok: false, status: res.status, csrfToken: finalCsrf, error: msg };
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      csrfToken: finalCsrf,
      error: extractUpstreamError(body, `Roblox login failed (HTTP ${res.status}).`),
    };
  }

  const user =
    body && typeof body === 'object' && 'user' in body
      ? (body as { user?: Record<string, unknown> }).user
      : null;
  const userId = user && typeof user.id === 'number' ? user.id : NaN;
  const name = user && typeof user.name === 'string' ? user.name : '';
  const displayName = user && typeof user.displayName === 'string' && user.displayName ? user.displayName : name;

  if (!Number.isFinite(userId) || !name) {
    return {
      ok: false,
      status: res.status,
      error: 'Roblox returned an unexpected login response without user details.',
    };
  }

  const extractedCookie = extractRobloSecurityFromSetCookie(res);
  const session: UpstreamRobloxSession = {
    userId,
    name,
    displayName,
    authSource: 'roblox-upstream',
    savedAt: Date.now(),
    wispRelayUrl: relayUrl,
  };
  saveUpstreamSession(session, extractedCookie, Boolean(input.persistCookie));
  return { ok: true, status: res.status, session };
}

export async function loginWithRobloSecurity(
  rawCookie: string,
  options: RobloxCookieLoginOptions = {},
): Promise<UpstreamAuthResult> {
  const normalized = normalizeRobloSecurityCookie(rawCookie);
  if (!normalized.ok) {
    return { ok: false, error: normalized.error };
  }

  const defaultFetch: typeof fetch = typeof window !== 'undefined' ? (wispFetch as typeof fetch) : fetch;
  const fetchFn = options.fetchImpl ?? defaultFetch;
  const relayUrl = resolveWispRelayUrl();

  let res: Response;
  try {
    res = await fetchFn(ROBLOX_ENDPOINTS.authenticatedUser, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Cookie: `.ROBLOSECURITY=${normalized.token}`,
        'X-Deblox-Wisp-Relay': relayUrl,
      },
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network error';
    return {
      ok: false,
      error: `Could not verify .ROBLOSECURITY token with users.roblox.com (${detail}). Check your Wisp relay (${relayUrl}) or CORS settings.`,
    };
  }

  const body = await res.json().catch(() => null);
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      status: res.status,
      error: extractUpstreamError(body, 'Roblox rejected this .ROBLOSECURITY token (expired or invalid).'),
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: extractUpstreamError(body, `Could not verify session with Roblox (HTTP ${res.status}).`),
    };
  }

  const rec = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  const userId = rec && typeof rec.id === 'number' ? rec.id : NaN;
  const name = rec && typeof rec.name === 'string' ? rec.name : '';
  const displayName = rec && typeof rec.displayName === 'string' && rec.displayName ? rec.displayName : name;

  if (!Number.isFinite(userId) || !name) {
    return {
      ok: false,
      status: res.status,
      error: 'Roblox did not return an authenticated user for this token.',
    };
  }

  const session: UpstreamRobloxSession = {
    userId,
    name,
    displayName,
    authSource: 'roblosecurity',
    savedAt: Date.now(),
    wispRelayUrl: relayUrl,
  };
  saveUpstreamSession(session, normalized.token, Boolean(options.persistCookie));
  return { ok: true, status: res.status, session };
}
