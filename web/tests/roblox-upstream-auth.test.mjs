import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('./') && !path.extname(specifier)) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});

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

function makeWindow() {
  const ls = createMemoryStorage();
  const ss = createMemoryStorage();
  return {
    location: { search: '', origin: 'https://deblox.pages.dev' },
    localStorage: ls,
    sessionStorage: ss,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
  };
}

const origWin = globalThis.window;
const origLs = globalThis.localStorage;
const origSs = globalThis.sessionStorage;

const cfgMod = await import('../src/lib/deblox-config.ts');
const authMod = await import('../src/lib/roblox-upstream-auth.ts');

const { setDebloxConfig, resetDebloxConfig } = cfgMod;
const {
  UPSTREAM_SESSION_STORAGE_KEY,
  UPSTREAM_COOKIE_SESSION_KEY,
  isServerlessMode,
  buildWispProxyTarget,
  normalizeRobloSecurityCookie,
  saveUpstreamSession,
  getUpstreamSession,
  clearUpstreamSession,
  loginWithRobloxCredentials,
  loginWithRobloSecurity,
  continueRobloxChallenge,
  decodeChallengeMetadata,
  encodeChallengeMetadata,
} = authMod;

test.beforeEach(() => {
  const w = makeWindow();
  globalThis.window = w;
  globalThis.localStorage = w.localStorage;
  globalThis.sessionStorage = w.sessionStorage;
  resetDebloxConfig();
});

test.after(() => {
  globalThis.window = origWin;
  globalThis.localStorage = origLs;
  globalThis.sessionStorage = origSs;
});

test('normalizeRobloSecurityCookie strips prefix and rejects invalid inputs', () => {
  const raw = '  .ROBLOSECURITY=_|WARNING:-DO-NOT-SHARE-THIS-EXAMPLE-TOKEN-123456; path=/  ';
  const ok = normalizeRobloSecurityCookie(raw);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.token, '_|WARNING:-DO-NOT-SHARE-THIS-EXAMPLE-TOKEN-123456');
  }
  assert.equal(normalizeRobloSecurityCookie('').ok, false);
  assert.equal(normalizeRobloSecurityCookie('short').ok, false);
  assert.equal(normalizeRobloSecurityCookie('validtoken123456789\r\nX-Inject: 1').ok, false);
  assert.equal(normalizeRobloSecurityCookie('valid token with spaces 123456').ok, false);
});

test('isServerlessMode switches with DebloxConfig and buildWispProxyTarget encodes target', () => {
  assert.equal(isServerlessMode(), true);
  setDebloxConfig({ mode: 'custom', backendUrl: 'https://roblox.in.net' });
  assert.equal(isServerlessMode(), false);
  setDebloxConfig({ mode: 'serverless', wispRelayUrl: 'https://holywisp.fracit.al' });
  assert.equal(isServerlessMode(), true);

  const target = buildWispProxyTarget('https://users.roblox.com/v1/users/authenticated');
  assert.equal(
    target,
    'https://holywisp.fracit.al/?url=https%3A%2F%2Fusers.roblox.com%2Fv1%2Fusers%2Fauthenticated',
  );
});

test('loginWithRobloxCredentials handles 200 success, 403 challenge, and invalid credentials honestly', async () => {
  // 200 success
  const okRes = await loginWithRobloxCredentials({
    cvalue: 'BuilderMan',
    password: 'correct-horse-battery',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          user: { id: 156, name: 'builderman', displayName: 'builderman' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.session?.userId, 156);
  assert.equal(okRes.session?.authSource, 'roblox-upstream');
  assert.equal(getUpstreamSession()?.name, 'builderman');

  // 403 + rblx-challenge-id -> honest challengeRequired without bypass
  const chRes = await loginWithRobloxCredentials({
    cvalue: 'BuilderMan',
    password: 'pw',
    fetchImpl: async () =>
      new Response(JSON.stringify({ errors: [{ code: 0, message: 'Challenge required' }] }), {
        status: 403,
        headers: {
          'Content-Type': 'application/json',
          'rblx-challenge-id': 'abc-123',
          'rblx-challenge-type': 'captcha',
        },
      }),
  });
  assert.equal(chRes.ok, false);
  assert.equal(chRes.challengeRequired, true);
  assert.equal(chRes.challengeType, 'captcha');
  assert.match(chRes.message || '', /\.ROBLOSECURITY/);

  // 403 invalid credentials
  const badRes = await loginWithRobloxCredentials({
    cvalue: 'BuilderMan',
    password: 'wrong',
    fetchImpl: async () =>
      new Response(JSON.stringify({ errors: [{ code: 1, message: 'Incorrect username or password.' }] }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.challengeRequired, undefined);
  assert.match(badRes.error || '', /Incorrect username or password/);
});

test('loginWithRobloSecurity verifies via upstream, rejects 401, and reports network errors', async () => {
  const token = '_|WARNING:-DO-NOT-SHARE-THIS-TEST-TOKEN-9876543210';
  const okRes = await loginWithRobloSecurity(token, {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ id: 42, name: 'alice', displayName: 'Alice' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.session?.userId, 42);
  assert.equal(okRes.session?.authSource, 'roblosecurity');
  assert.equal(globalThis.window.sessionStorage.getItem(UPSTREAM_COOKIE_SESSION_KEY), token);
  assert.equal(globalThis.window.localStorage.getItem(UPSTREAM_COOKIE_SESSION_KEY), null);

  clearUpstreamSession();
  assert.equal(getUpstreamSession(), null);
  assert.equal(globalThis.window.sessionStorage.getItem(UPSTREAM_COOKIE_SESSION_KEY), null);

  const rejectRes = await loginWithRobloSecurity(token, {
    fetchImpl: async () => new Response(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }), { status: 401 }),
  });
  assert.equal(rejectRes.ok, false);
  assert.equal(rejectRes.status, 401);
  assert.equal(getUpstreamSession(), null);

  const netRes = await loginWithRobloSecurity(token, {
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  assert.equal(netRes.ok, false);
  assert.match(netRes.error || '', /Failed to fetch/);
  assert.equal(getUpstreamSession(), null);
});

test('saveUpstreamSession and clearUpstreamSession isolate cookie storage cleanly', () => {
  saveUpstreamSession(
    {
      userId: 7,
      name: 'seven',
      displayName: 'Seven',
      authSource: 'roblosecurity',
      savedAt: 1000,
      wispRelayUrl: 'https://holywisp.fracit.al/',
    },
    'secret-cookie-token-123456',
    false,
  );
  const rawStored = globalThis.window.localStorage.getItem(UPSTREAM_SESSION_STORAGE_KEY);
  assert.ok(rawStored);
  assert.equal(rawStored.includes('secret-cookie-token'), false);
  assert.equal(globalThis.window.sessionStorage.getItem(UPSTREAM_COOKIE_SESSION_KEY), 'secret-cookie-token-123456');

  clearUpstreamSession();
  assert.equal(globalThis.window.localStorage.getItem(UPSTREAM_SESSION_STORAGE_KEY), null);
  assert.equal(globalThis.window.sessionStorage.getItem(UPSTREAM_COOKIE_SESSION_KEY), null);
});

test('loginWithRobloxCredentials retries once on 403 x-csrf-token and decodes challenge metadata', async () => {
  const seen = [];
  const metaB64 = encodeChallengeMetadata({
    unifiedCaptchaId: 'ucap-123',
    dataExchangeBlob: 'blob-xyz',
    actionType: 'Login',
  });
  const fetchImpl = async (_url, init) => {
    seen.push(init.headers);
    if (seen.length === 1) {
      return new Response(JSON.stringify({ errors: [{ code: 0, message: 'Token Validation Failed' }] }), {
        status: 403,
        headers: { 'x-csrf-token': 'csrf-abc' },
      });
    }
    return new Response(JSON.stringify({ errors: [{ code: 0, message: 'Challenge is required to authorize the request' }] }), {
      status: 403,
      headers: {
        'x-csrf-token': 'csrf-abc',
        'rblx-challenge-id': 'cid-999',
        'rblx-challenge-type': 'captcha',
        'rblx-challenge-metadata': metaB64,
      },
    });
  };
  const res = await loginWithRobloxCredentials({ cvalue: 'alice', password: 'pw', fetchImpl });
  assert.equal(seen.length, 2);
  assert.equal(seen[1]['X-CSRF-Token'], 'csrf-abc');
  assert.equal(res.ok, false);
  assert.equal(res.challengeRequired, true);
  assert.equal(res.challengeId, 'cid-999');
  assert.equal(res.challengeType, 'captcha');
  assert.equal(res.csrfToken, 'csrf-abc');
  assert.equal(res.challengeMetadata?.unifiedCaptchaId, 'ucap-123');
  assert.equal(res.challengeMetadata?.dataExchangeBlob, 'blob-xyz');
  assert.equal(decodeChallengeMetadata(metaB64)?.actionType, 'Login');
});

test('continueRobloxChallenge sends challenge fields and retries on CSRF 403', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    if (calls.length === 1) {
      return new Response('{}', { status: 403, headers: { 'x-csrf-token': 'csrf-next' } });
    }
    return new Response('{}', { status: 200, headers: { 'x-csrf-token': 'csrf-next' } });
  };
  const res = await continueRobloxChallenge({
    challengeId: 'cid-999',
    challengeType: 'captcha',
    challengeMetadata: 'meta-b64',
    csrfToken: 'csrf-old',
    fetchImpl,
  });
  assert.equal(res.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.challengeId, 'cid-999');
  assert.equal(calls[1].headers['X-CSRF-Token'], 'csrf-next');
});
