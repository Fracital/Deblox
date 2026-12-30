import test from 'node:test';
import assert from 'node:assert/strict';

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    clear() {
      map.clear();
    },
    key(i) {
      return Array.from(map.keys())[i] ?? null;
    },
  };
}

function createFakeWindow(search = '') {
  const listeners = new Map();
  const storage = createMemoryStorage();
  const win = {
    location: { search, origin: 'https://deblox.local' },
    localStorage: storage,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      const set = listeners.get(ev.type);
      if (set) {
        for (const fn of set) fn(ev);
      }
      return true;
    },
  };
  return win;
}

const origWindow = globalThis.window;
const origLocalStorage = globalThis.localStorage;

const mod = await import('../src/lib/deblox-config.ts');
const {
  DEBLOX_CONFIG_STORAGE_KEY,
  DEBLOX_CONFIG_CHANGE_EVENT,
  DEFAULT_DEBLOX_CONFIG,
  getDebloxConfig,
  setDebloxConfig,
  resetDebloxConfig,
  resolveApiUrl,
  resolveWispRelayUrl,
  resolveAuthMode,
  subscribeDebloxConfig,
} = mod;

test.beforeEach(() => {
  const win = createFakeWindow('');
  globalThis.window = win;
  globalThis.localStorage = win.localStorage;
});

test.after(() => {
  globalThis.window = origWindow;
  globalThis.localStorage = origLocalStorage;
});

test('returns defaults when no overrides are set', () => {
  const cfg = getDebloxConfig();
  assert.equal(cfg.mode, 'serverless');
  assert.equal(cfg.wispRelayUrl, 'https://holywisp.fracit.al/');
  assert.equal(cfg.backendUrl, '');
  assert.deepEqual(cfg.presets, {
    robloxInNet: 'https://roblox.in.net',
    robloxCom: 'https://roblox.com',
    fracital: 'https://fracit.al',
  });
  assert.equal(resolveApiUrl('/roblox/account/session'), '/roblox/account/session');
  assert.equal(resolveWispRelayUrl(), 'https://holywisp.fracit.al/');
  assert.equal(resolveAuthMode(), 'upstream-wisp');
});

test('setDebloxConfig persists to localStorage and emits change events', () => {
  const events = [];
  const winEvents = [];
  const unsub = subscribeDebloxConfig((c) => events.push(c));
  globalThis.window.addEventListener(DEBLOX_CONFIG_CHANGE_EVENT, (ev) => winEvents.push(ev.detail));

  const updated = setDebloxConfig({
    mode: 'custom',
    backendUrl: 'https://api.example.com///',
    wispRelayUrl: 'wss://relay.example.com',
  });
  assert.equal(updated.mode, 'custom');
  assert.equal(updated.backendUrl, 'https://api.example.com');
  assert.equal(updated.wispRelayUrl, 'wss://relay.example.com/');
  assert.equal(resolveApiUrl('/roblox/catalog/entries'), 'https://api.example.com/roblox/catalog/entries');
  assert.equal(resolveApiUrl('roblox/catalog/entries'), 'https://api.example.com/roblox/catalog/entries');
  assert.equal(resolveApiUrl('https://other.example.com/foo'), 'https://other.example.com/foo');
  assert.equal(resolveWispRelayUrl(), 'wss://relay.example.com/');
  assert.equal(resolveAuthMode(), 'fracital-central');

  const stored = JSON.parse(globalThis.window.localStorage.getItem(DEBLOX_CONFIG_STORAGE_KEY));
  assert.equal(stored.backendUrl, 'https://api.example.com');
  assert.equal(stored.wispRelayUrl, 'wss://relay.example.com/');
  assert.equal(events.length, 1);
  assert.equal(winEvents.length, 1);

  unsub();
  resetDebloxConfig();
  assert.equal(globalThis.window.localStorage.getItem(DEBLOX_CONFIG_STORAGE_KEY), null);
  assert.equal(getDebloxConfig().mode, DEFAULT_DEBLOX_CONFIG.mode);
  assert.equal(events.length, 1);
  assert.equal(winEvents.length, 2);
});

test('resolution priority: URL params > window.__DEBLOX_CONFIG__ > localStorage > defaults', () => {
  globalThis.window.localStorage.setItem(
    DEBLOX_CONFIG_STORAGE_KEY,
    JSON.stringify({
      mode: 'custom',
      backendUrl: 'https://stored.example.com',
      wispRelayUrl: 'https://stored-wisp.example.com/',
    }),
  );
  assert.equal(getDebloxConfig().backendUrl, 'https://stored.example.com');

  globalThis.window.__DEBLOX_CONFIG__ = {
    mode: 'custom',
    backendUrl: 'https://win.example.com/',
    wispRelayUrl: 'https://win-wisp.example.com',
  };
  assert.equal(getDebloxConfig().backendUrl, 'https://win.example.com');
  assert.equal(getDebloxConfig().wispRelayUrl, 'https://win-wisp.example.com/');

  globalThis.window.location.search = '?backend=https://param.example.com/&wisp=wss://param-wisp.example.com';
  const cfg = getDebloxConfig();
  assert.equal(cfg.mode, 'custom');
  assert.equal(cfg.backendUrl, 'https://param.example.com');
  assert.equal(cfg.wispRelayUrl, 'wss://param-wisp.example.com/');

  globalThis.window.location.search = '?backend=serverless';
  assert.equal(getDebloxConfig().mode, 'serverless');
  assert.equal(resolveApiUrl('/roblox/account/session'), '/roblox/account/session');
  assert.equal(resolveAuthMode(), 'upstream-wisp');
});

test('rejects invalid URL schemes and falls back safely', () => {
  globalThis.window.__DEBLOX_CONFIG__ = {
    mode: 'custom',
    backendUrl: 'javascript:alert(1)',
    wispRelayUrl: 'ftp://bad.example.com/relay',
  };
  const cfg = getDebloxConfig();
  assert.equal(cfg.backendUrl, '');
  assert.equal(cfg.wispRelayUrl, 'https://holywisp.fracit.al/');

  globalThis.window.location.search = '?backend=javascript:alert(1)&wisp=data:text/plain,hi';
  const cfg2 = getDebloxConfig();
  assert.equal(cfg2.backendUrl, '');
  assert.equal(cfg2.wispRelayUrl, 'https://holywisp.fracit.al/');

  globalThis.window.__DEBLOX_CONFIG__ = { wispRelayUrl: 'https://anura.pro/' };
  globalThis.window.location.search = '';
  assert.equal(getDebloxConfig().wispRelayUrl, 'https://holywisp.fracit.al/');
});
