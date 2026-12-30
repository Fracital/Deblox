// Browser Wisp fetch client backed by /assets/rt/hw.mjs (HolyWispTransport).
// Tunnels real upstream HTTPS requests (e.g. *.roblox.com) over WebSocket Wisp
// using the configured relay URL from deblox-config.ts.

import { resolveWispRelayUrl, subscribeDebloxConfig } from './deblox-config';

export const WISP_RUNTIME_MODULE_PATH = '/assets/rt/hw.mjs';
const ROBLOX_COOKIE_SESSION_KEY = 'deblox.roblox.cookie';
const DEFAULT_WISP_WS_URL = 'wss://holywisp.fracit.al/';
const FALLBACK_WISP_RELAYS = ['wss://holywisp.fracit.al/', 'wss://wispbaby.fracit.al/'];

interface HolyWispRequestResult {
  status: number;
  statusText?: string;
  headers?: Headers | Array<[string, string]> | Record<string, string | string[]>;
  body?: ReadableStream<Uint8Array> | Uint8Array | ArrayBuffer | Blob | string | null;
  httpVersion?: string;
}

interface HolyWispTransportInstance {
  readonly ready: boolean;
  init(): Promise<void>;
  request(
    url: URL,
    method: string,
    body: BodyInit | Uint8Array | ArrayBuffer | string | null | undefined,
    headers: Array<[string, string]>,
    signal?: AbortSignal,
  ): Promise<HolyWispRequestResult>;
  close(): void;
}

interface HolyWispModule {
  HolyWispTransport: new (opts: { wisp: string }) => HolyWispTransportInstance;
}

export interface WispFetchInit extends RequestInit {
  includeAuth?: boolean;
}

let cachedTransport: HolyWispTransportInstance | null = null;
let cachedRelayUrl = '';
let inflightInit: Promise<HolyWispTransportInstance> | null = null;
let configUnsub: (() => void) | null = null;

export function toWispWsUrl(relayUrl?: string): string {
  const raw = (relayUrl ?? '').trim() || DEFAULT_WISP_WS_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return DEFAULT_WISP_WS_URL;
  }
  if (parsed.protocol === 'https:') {
    parsed.protocol = 'wss:';
  } else if (parsed.protocol === 'http:') {
    parsed.protocol = 'ws:';
  } else if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
    return DEFAULT_WISP_WS_URL;
  }
  const href = parsed.href;
  return href.endsWith('/') ? href : `${href}/`;
}

export function resetWispTransport(): void {
  const prev = cachedTransport;
  cachedTransport = null;
  cachedRelayUrl = '';
  inflightInit = null;
  if (prev) {
    try {
      prev.close();
    } catch {
      // ignore close errors during teardown
    }
  }
}

function ensureConfigSubscription(): void {
  if (configUnsub) return;
  configUnsub = subscribeDebloxConfig(() => {
    const nextWs = toWispWsUrl(resolveWispRelayUrl());
    if (nextWs !== cachedRelayUrl) {
      resetWispTransport();
    }
  });
}

async function getOrInitTransport(): Promise<HolyWispTransportInstance> {
  if (typeof window === 'undefined') {
    throw new Error('Wisp transport is only available in the browser runtime.');
  }
  ensureConfigSubscription();
  const relayWs = toWispWsUrl(resolveWispRelayUrl());
  if (cachedTransport && cachedRelayUrl === relayWs && cachedTransport.ready) {
    return cachedTransport;
  }
  if (cachedTransport && cachedRelayUrl !== relayWs) {
    resetWispTransport();
  }
  if (inflightInit && cachedRelayUrl === relayWs) {
    return inflightInit;
  }

  cachedRelayUrl = relayWs;
  const initPromise = (async () => {
    const modUrl = WISP_RUNTIME_MODULE_PATH;
    const mod = (await import(/* @vite-ignore */ modUrl)) as HolyWispModule;
    if (!mod || typeof mod.HolyWispTransport !== 'function') {
      throw new Error('HolyWispTransport export missing from /assets/rt/hw.mjs');
    }
    const candidates = [relayWs, ...FALLBACK_WISP_RELAYS.filter((u) => u !== relayWs)];
    let lastErr: unknown = null;
    for (const candidate of candidates) {
      const transport = new mod.HolyWispTransport({ wisp: candidate });
      try {
        await transport.init();
        if (cachedRelayUrl !== relayWs) {
          try {
            transport.close();
          } catch {
            // ignore
          }
          throw new Error('Wisp relay URL changed during initialization.');
        }
        cachedTransport = transport;
        return transport;
      } catch (err) {
        lastErr = err;
        try {
          transport.close();
        } catch {
          // ignore
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Failed to connect to any Wisp relay.');
  })();

  inflightInit = initPromise;
  try {
    return await initPromise;
  } catch (err) {
    if (inflightInit === initPromise) {
      inflightInit = null;
      if (!cachedTransport) cachedRelayUrl = '';
    }
    throw err;
  } finally {
    if (inflightInit === initPromise) {
      inflightInit = null;
    }
  }
}

function isRobloxHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'roblox.com' || h.endsWith('.roblox.com');
}

function readRobloSecurityCookie(): string {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return '';
    return (window.sessionStorage.getItem(ROBLOX_COOKIE_SESSION_KEY) || '').trim();
  } catch {
    return '';
  }
}

function normalizeRequestHeaders(
  input: HeadersInit | undefined,
  target: URL,
  includeAuth: boolean,
): Array<[string, string]> {
  const h = new Headers(input ?? {});
  if (includeAuth && isRobloxHostname(target.hostname) && !h.has('cookie')) {
    const token = readRobloSecurityCookie();
    if (token) {
      h.set('Cookie', `.ROBLOSECURITY=${token}`);
    }
  }
  const out: Array<[string, string]> = [];
  h.forEach((val, key) => {
    out.push([key, val]);
  });
  return out;
}

function toWebHeaders(raw: HolyWispRequestResult['headers']): Headers {
  const out = new Headers();
  if (!raw) return out;
  if (raw instanceof Headers) {
    raw.forEach((val, key) => out.append(key, val));
    return out;
  }
  if (Array.isArray(raw)) {
    for (const pair of raw) {
      if (Array.isArray(pair) && pair.length >= 2) {
        out.append(String(pair[0]), String(pair[1]));
      }
    }
    return out;
  }
  for (const [key, val] of Object.entries(raw)) {
    if (Array.isArray(val)) {
      for (const item of val) out.append(key, String(item));
    } else if (val !== undefined) {
      out.append(key, String(val));
    }
  }
  return out;
}

function toResponseBody(
  status: number,
  method: string,
  body: HolyWispRequestResult['body'],
): BodyInit | null {
  if (method.toUpperCase() === 'HEAD' || status === 204 || status === 205 || status === 304) {
    return null;
  }
  if (body === null || body === undefined) return null;
  return body as BodyInit;
}

export async function wispFetch(url: string | URL, init: WispFetchInit = {}): Promise<Response> {
  if (typeof window === 'undefined') {
    throw new Error('wispFetch requires a browser runtime (HolyWispTransport is browser-only).');
  }
  const target = url instanceof URL ? url : new URL(String(url));
  const method = (init.method || 'GET').toUpperCase();
  const includeAuth = init.includeAuth !== false;
  const headers = normalizeRequestHeaders(init.headers, target, includeAuth);
  const transport = await getOrInitTransport();
  const result = await transport.request(
    target,
    method,
    init.body ?? null,
    headers,
    init.signal ?? undefined,
  );
  const status = typeof result.status === 'number' && result.status >= 200 && result.status <= 599
    ? result.status
    : 502;
  const resHeaders = toWebHeaders(result.headers);
  const resBody = toResponseBody(status, method, result.body);
  return new Response(resBody, {
    status,
    statusText: typeof result.statusText === 'string' ? result.statusText : '',
    headers: resHeaders,
  });
}

export async function wispFetchJson<T = unknown>(url: string | URL, init: WispFetchInit = {}): Promise<T> {
  const headers = new Headers(init.headers ?? {});
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  const res = await wispFetch(url, { ...init, headers });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Upstream HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  if (!text) return null as T;
  return JSON.parse(text) as T;
}
