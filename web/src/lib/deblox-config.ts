// Runtime configuration for Dual Backend Mode in Deblox.
// Lets the same static build switch between serverless (Wisp relay) and
// custom backend mode at runtime without rebuilding.

export type DebloxBackendMode = 'serverless' | 'custom';
export type DebloxAuthMode = 'upstream-wisp' | 'fracital-central';

export interface DebloxConfig {
  mode: DebloxBackendMode;
  wispRelayUrl: string;
  backendUrl: string;
  presets: Record<string, string>;
}

export type DebloxConfigListener = (config: DebloxConfig) => void;

export interface DebloxConfigGlobal {
  get: () => DebloxConfig;
  set: (partial: Partial<DebloxConfig>) => DebloxConfig;
  reset: () => DebloxConfig;
  resolveApiUrl: (path: string) => string;
  resolveWispRelayUrl: () => string;
  resolveAuthMode: () => DebloxAuthMode;
  subscribe: (cb: DebloxConfigListener) => () => void;
}

declare global {
  interface Window {
    __DEBLOX_CONFIG__?: Partial<DebloxConfig>;
    DebloxConfig?: DebloxConfigGlobal;
    setDebloxConfig?: (partial: Partial<DebloxConfig>) => DebloxConfig;
  }
}

export const DEBLOX_CONFIG_STORAGE_KEY = 'deblox.config';
export const DEBLOX_CONFIG_CHANGE_EVENT = 'deblox:config-change';

const ALLOWED_SCHEMES = new Set(['http:', 'https:', 'ws:', 'wss:']);

export const DEFAULT_DEBLOX_PRESETS: Readonly<Record<string, string>> = Object.freeze({
  robloxInNet: 'https://roblox.in.net',
  robloxCom: 'https://roblox.com',
  fracital: 'https://fracit.al',
});

export const DEFAULT_DEBLOX_CONFIG: Readonly<DebloxConfig> = Object.freeze({
  mode: 'serverless',
  wispRelayUrl: 'https://holywisp.fracit.al/',
  backendUrl: '',
  presets: { ...DEFAULT_DEBLOX_PRESETS },
});

const listeners = new Set<DebloxConfigListener>();

function getWindow(): (Window & typeof globalThis) | undefined {
  return typeof window !== 'undefined' ? window : undefined;
}

function safeParseUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (!ALLOWED_SCHEMES.has(u.protocol)) return null;
    return u;
  } catch {
    return null;
  }
}

function normalizeBackendUrl(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const parsed = safeParseUrl(trimmed);
  if (!parsed) return fallback;
  return parsed.href.replace(/\/+$/, '');
}

const LEGACY_BROKEN_WISP_RELAYS = new Set([
  'https://anura.pro/',
  'http://anura.pro/',
  'wss://anura.pro/',
  'ws://anura.pro/',
]);

function normalizeWispRelayUrl(raw: unknown, fallback = DEFAULT_DEBLOX_CONFIG.wispRelayUrl): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = safeParseUrl(trimmed);
  if (!parsed) return fallback;
  const href = parsed.href;
  const normalized = href.endsWith('/') ? href : `${href}/`;
  if (LEGACY_BROKEN_WISP_RELAYS.has(normalized.toLowerCase())) {
    return DEFAULT_DEBLOX_CONFIG.wispRelayUrl;
  }
  return normalized;
}

function normalizeMode(raw: unknown, fallback: DebloxBackendMode): DebloxBackendMode {
  if (raw === 'serverless' || raw === 'custom') return raw;
  return fallback;
}

function normalizePresets(raw: unknown, base: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...base };
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== 'string') continue;
    const normalized = normalizeBackendUrl(v, '');
    if (normalized) out[k] = normalized;
  }
  return out;
}

function readStoredConfig(): Partial<DebloxConfig> {
  try {
    const win = getWindow();
    const storage = win?.localStorage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!storage) return {};
    const raw = storage.getItem(DEBLOX_CONFIG_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Partial<DebloxConfig>;
  } catch {
    return {};
  }
}

function writeStoredConfig(cfg: DebloxConfig): void {
  try {
    const win = getWindow();
    const storage = win?.localStorage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!storage) return;
    storage.setItem(
      DEBLOX_CONFIG_STORAGE_KEY,
      JSON.stringify({
        mode: cfg.mode,
        wispRelayUrl: cfg.wispRelayUrl,
        backendUrl: cfg.backendUrl,
        presets: cfg.presets,
      }),
    );
  } catch {
    // ignore storage errors
  }
}

function removeStoredConfig(): void {
  try {
    const win = getWindow();
    const storage = win?.localStorage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!storage) return;
    storage.removeItem(DEBLOX_CONFIG_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function readUrlParamOverrides(): Partial<DebloxConfig> {
  try {
    const win = getWindow();
    const search = win?.location?.search;
    if (!search) return {};
    const params = new URLSearchParams(search);
    const out: Partial<DebloxConfig> = {};

    const backendParam = params.get('backend');
    if (backendParam !== null) {
      const trimmed = backendParam.trim();
      if (trimmed === 'serverless') {
        out.mode = 'serverless';
      } else if (trimmed === 'custom') {
        out.mode = 'custom';
      } else if (trimmed) {
        const parsed = safeParseUrl(trimmed);
        if (parsed) {
          out.mode = 'custom';
          out.backendUrl = parsed.href.replace(/\/+$/, '');
        }
      }
    }

    const wispParam = params.get('wisp');
    if (wispParam !== null) {
      const trimmed = wispParam.trim();
      if (trimmed) {
        const parsed = safeParseUrl(trimmed);
        if (parsed) {
          out.wispRelayUrl = parsed.href.endsWith('/') ? parsed.href : `${parsed.href}/`;
        }
      }
    }

    return out;
  } catch {
    return {};
  }
}

function applyLayer(base: DebloxConfig, layer: Partial<DebloxConfig> | undefined): DebloxConfig {
  if (!layer || typeof layer !== 'object') return base;
  const nextBackendUrl =
    layer.backendUrl !== undefined ? normalizeBackendUrl(layer.backendUrl, base.backendUrl) : base.backendUrl;
  const nextWispRelayUrl =
    layer.wispRelayUrl !== undefined
      ? normalizeWispRelayUrl(layer.wispRelayUrl, base.wispRelayUrl)
      : base.wispRelayUrl;
  const nextMode = layer.mode !== undefined ? normalizeMode(layer.mode, base.mode) : base.mode;
  const nextPresets = layer.presets !== undefined ? normalizePresets(layer.presets, base.presets) : base.presets;

  return {
    mode: nextMode,
    wispRelayUrl: nextWispRelayUrl,
    backendUrl: nextBackendUrl,
    presets: nextPresets,
  };
}

function cloneConfig(cfg: DebloxConfig): DebloxConfig {
  return {
    mode: cfg.mode,
    wispRelayUrl: cfg.wispRelayUrl,
    backendUrl: cfg.backendUrl,
    presets: { ...cfg.presets },
  };
}

function emitConfigChange(cfg: DebloxConfig): void {
  const snapshot = cloneConfig(cfg);
  for (const cb of Array.from(listeners)) {
    try {
      cb(snapshot);
    } catch {
      // isolate listener errors
    }
  }
  const win = getWindow();
  if (win && typeof win.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    try {
      win.dispatchEvent(new CustomEvent(DEBLOX_CONFIG_CHANGE_EVENT, { detail: snapshot }));
    } catch {
      // ignore dispatch failures
    }
  }
}

export function getDebloxConfig(): DebloxConfig {
  let cfg: DebloxConfig = cloneConfig(DEFAULT_DEBLOX_CONFIG);
  cfg = applyLayer(cfg, readStoredConfig());
  const win = getWindow();
  if (win?.__DEBLOX_CONFIG__ && typeof win.__DEBLOX_CONFIG__ === 'object') {
    cfg = applyLayer(cfg, win.__DEBLOX_CONFIG__);
  }
  cfg = applyLayer(cfg, readUrlParamOverrides());
  return cfg;
}

export function setDebloxConfig(partial: Partial<DebloxConfig>): DebloxConfig {
  const storedBase = applyLayer(cloneConfig(DEFAULT_DEBLOX_CONFIG), readStoredConfig());
  const nextStored = applyLayer(storedBase, partial);
  writeStoredConfig(nextStored);
  const effective = getDebloxConfig();
  emitConfigChange(effective);
  return effective;
}

export function resetDebloxConfig(): DebloxConfig {
  removeStoredConfig();
  const effective = getDebloxConfig();
  emitConfigChange(effective);
  return effective;
}

export function resolveApiUrl(path: string): string {
  if (!path) return path;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path)) return path;
  const cfg = getDebloxConfig();
  if (cfg.mode !== 'custom' || !cfg.backendUrl) return path;
  const rel = path.startsWith('/') ? path : `/${path}`;
  return `${cfg.backendUrl}${rel}`;
}

export function resolveWispRelayUrl(): string {
  return getDebloxConfig().wispRelayUrl;
}

export function resolveAuthMode(): DebloxAuthMode {
  return getDebloxConfig().mode === 'custom' ? 'fracital-central' : 'upstream-wisp';
}

export function subscribeDebloxConfig(cb: DebloxConfigListener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function attachGlobalHook(): void {
  const win = getWindow();
  if (!win) return;
  win.DebloxConfig = {
    get: getDebloxConfig,
    set: setDebloxConfig,
    reset: resetDebloxConfig,
    resolveApiUrl,
    resolveWispRelayUrl,
    resolveAuthMode,
    subscribe: subscribeDebloxConfig,
  };
  win.setDebloxConfig = setDebloxConfig;
}

attachGlobalHook();
