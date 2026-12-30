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
  return {
    location: { search: '', origin: 'https://deblox.pages.dev' },
    localStorage: createMemoryStorage(),
    sessionStorage: createMemoryStorage(),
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
const wispMod = await import('../src/lib/wisp-fetch.ts');
const srvMod = await import('../src/lib/roblox-serverless-api.ts');

const { setDebloxConfig, resetDebloxConfig, getDebloxConfig } = cfgMod;
const { toWispWsUrl } = wispMod;
const { handleServerlessRobloxApi, clearServerlessApiCache } = srvMod;

test.beforeEach(() => {
  const w = makeWindow();
  globalThis.window = w;
  globalThis.localStorage = w.localStorage;
  globalThis.sessionStorage = w.sessionStorage;
  resetDebloxConfig();
  clearServerlessApiCache();
});

test.after(() => {
  globalThis.window = origWin;
  globalThis.localStorage = origLs;
  globalThis.sessionStorage = origSs;
});

test('toWispWsUrl converts http/https schemes and enforces trailing slash', () => {
  assert.equal(toWispWsUrl('https://anura.pro/'), 'wss://anura.pro/');
  assert.equal(toWispWsUrl('https://anura.pro'), 'wss://anura.pro/');
  assert.equal(toWispWsUrl('http://localhost:8080/wisp'), 'ws://localhost:8080/wisp/');
  assert.equal(toWispWsUrl('wss://holywisp.fracit.al'), 'wss://holywisp.fracit.al/');
  assert.equal(toWispWsUrl(''), 'wss://holywisp.fracit.al/');
  assert.equal(toWispWsUrl('ftp://invalid.example.com'), 'wss://holywisp.fracit.al/');
});

test('omni-bundle skips Filters sort and returns mapped real game sorts', async () => {
  const mockFetch = async (url) => {
    if (url.includes('/explore-api/v1/get-sorts')) {
      return new Response(
        JSON.stringify({
          sorts: [
            { contentType: 'Filters', sortId: 'filters_v5', sortDisplayName: '', games: [] },
            {
              contentType: 'Games',
              sortId: 'top-playing-now',
              sortDisplayName: 'Top Playing Now',
              games: [
                {
                  universeId: 9001,
                  rootPlaceId: 9002,
                  name: 'Live Game',
                  playerCount: 12345,
                  totalUpVotes: 90,
                  totalDownVotes: 10,
                  creatorName: 'Creator',
                  creatorId: 1,
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/v1/games/icons')) {
      return new Response(
        JSON.stringify({
          data: [{ targetId: 9001, imageUrl: 'https://tr.rbxcdn.com/mock-icon.png' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  };

  const res = await handleServerlessRobloxApi('/roblox/omni-bundle', { method: 'GET' }, mockFetch);
  assert.ok(res);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.sorts.length, 1);
  assert.equal(body.sorts[0].topicId, 'top_playing');
  assert.equal(body.sorts[0].sort, 'top-playing-now');
  assert.equal(body.contentMetadata.Game['9002'].playerCount, 12345);
  assert.equal(body.contentMetadata.Game['9002'].iconUrl, 'https://tr.rbxcdn.com/mock-icon.png');
  assert.equal(body.contentMetadata.Game['9002'].likeRatio, 90);
});

test('explore-api sort + icon fetch maps to CatalogHome, CatalogEntries, and Trending shapes', async () => {
  const calls = [];
  const mockFetch = async (url) => {
    calls.push(url);
    if (url.includes('/explore-api/v1/get-sorts')) {
      return new Response(
        JSON.stringify({
          sorts: [
            {
              sortId: 'top-playing-now',
              sortDisplayName: 'Top Playing Now',
              games: [
                {
                  universeId: 1001,
                  rootPlaceId: 2001,
                  name: 'Brookhaven RP',
                  playerCount: 420000,
                  totalUpVotes: 900,
                  totalDownVotes: 100,
                  genre: 'Town and City',
                  creatorName: 'Wolfpaq',
                  creatorId: 55,
                },
                {
                  universeId: 1002,
                  rootPlaceId: 2002,
                  name: 'Adopt Me!',
                  playerCount: 150000,
                  totalUpVotes: 800,
                  totalDownVotes: 200,
                  genre: 'RPG',
                  creatorName: 'Uplift Games',
                  creatorId: 77,
                },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('thumbnails.roblox.com/v1/games/icons')) {
      return new Response(
        JSON.stringify({
          data: [
            { targetId: 1001, imageUrl: 'https://tr.rbxcdn.com/icon-1001.png' },
            { targetId: 1002, imageUrl: 'https://tr.rbxcdn.com/icon-1002.png' },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  };

  const homeRes = await handleServerlessRobloxApi('/roblox/catalog/home', {}, mockFetch);
  assert.ok(homeRes);
  assert.equal(homeRes.status, 200);
  const homeJson = await homeRes.json();
  assert.equal(homeJson.sorts.length, 1);
  assert.equal(homeJson.entries[0].placeId, 2001);
  assert.equal(homeJson.entries[0].title, 'Brookhaven RP');
  assert.equal(homeJson.entries[0].activePlayers, 420000);
  assert.equal(homeJson.entries[0].thumbnail, 'https://tr.rbxcdn.com/icon-1001.png');

  // Second call should hit 60s in-memory cache (no extra explore-api request).
  const trendRes = await handleServerlessRobloxApi(
    '/roblox/trending?era=all&sort=most_playing&page=1&limit=10',
    {},
    mockFetch,
  );
  assert.ok(trendRes);
  const trendJson = await trendRes.json();
  assert.equal(trendJson.entries[0].title, 'Brookhaven RP');
  assert.equal(trendJson.entries[0].playing, 420000);
  assert.equal(trendJson.entries[0].likeRatio, 90);
  assert.equal(trendJson.entries[0].iconUrl, 'https://tr.rbxcdn.com/icon-1001.png');
  assert.equal(calls.filter((u) => u.includes('/get-sorts')).length, 1);
});

test('catalog search joins real thumbnails onto MarketListing items', async () => {
  const mockFetch = async (url) => {
    if (url.includes('catalog.roblox.com/v1/search/items/details')) {
      return new Response(
        JSON.stringify({
          nextPageCursor: 'next-1',
          data: [
            {
              id: 500,
              name: 'Dominus Test',
              itemType: 'Asset',
              assetType: 8,
              price: 1200,
              creatorTargetId: 1,
              itemRestrictions: ['Limited'],
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('thumbnails.roblox.com/v1/assets')) {
      return new Response(
        JSON.stringify({
          data: [{ targetId: 500, imageUrl: 'https://tr.rbxcdn.com/asset-500.png' }],
        }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  };

  const res = await handleServerlessRobloxApi('/roblox/market/listings?q=Dominus&limit=30', {}, mockFetch);
  assert.ok(res);
  const json = await res.json();
  assert.equal(json.hasMore, true);
  assert.equal(json.nextCursor, 'next-1');
  assert.equal(json.listings[0].listingId, 500);
  assert.equal(json.listings[0].title, 'Dominus Test');
  assert.equal(json.listings[0].priceUnits, 1200);
  assert.equal(json.listings[0].isLimited, true);
  assert.equal(json.listings[0].thumbnail, 'https://tr.rbxcdn.com/asset-500.png');
});

test('signed-out vs signed-in account and friends mapping', async () => {
  const mockFetch = async (url) => {
    if (url.includes('users.roblox.com/v1/users/authenticated')) {
      return new Response(JSON.stringify({ id: 99, name: 'devuser', displayName: 'Dev User' }), { status: 200 });
    }
    if (url.includes('thumbnails.roblox.com/v1/users/avatar-headshot')) {
      return new Response(
        JSON.stringify({ data: [{ targetId: 99, imageUrl: 'https://tr.rbxcdn.com/head-99.png' }] }),
        { status: 200 },
      );
    }
    if (url.includes('friends.roblox.com/v1/users/99/friends')) {
      return new Response(
        JSON.stringify({ data: [{ id: 101, name: 'buddy', displayName: 'Buddy', isOnline: true }] }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  };

  // Signed out
  const outSess = await handleServerlessRobloxApi('/roblox/account/session', {}, mockFetch);
  assert.equal(outSess.status, 401);
  const outFriends = await handleServerlessRobloxApi('/roblox/social/friends', {}, mockFetch);
  assert.deepEqual(await outFriends.json(), { data: [] });

  // Signed in
  globalThis.window.sessionStorage.setItem('deblox.roblox.cookie', 'valid-test-cookie-token-123456');
  const inSess = await handleServerlessRobloxApi('/roblox/account/session', {}, mockFetch);
  assert.equal(inSess.status, 200);
  const inJson = await inSess.json();
  assert.equal(inJson.authenticated, true);
  assert.equal(inJson.username, 'devuser');
  assert.equal(inJson.thumbnail, 'https://tr.rbxcdn.com/head-99.png');

  const inFriends = await handleServerlessRobloxApi('/roblox/social/friends', {}, mockFetch);
  const friendsJson = await inFriends.json();
  assert.equal(friendsJson.data.length, 1);
  assert.equal(friendsJson.data[0].name, 'buddy');
  assert.equal(friendsJson.data[0].isOnline, true);
});

test('RCC routes return empty cleanly and custom mode is preserved', async () => {
  const rooms = await handleServerlessRobloxApi('/rcc/rooms');
  assert.deepEqual(await rooms.json(), { rooms: [] });
  const places = await handleServerlessRobloxApi('/rcc/places');
  assert.deepEqual(await places.json(), { places: [] });
  const v1Rooms = await handleServerlessRobloxApi('/v1/rcc/rooms');
  assert.deepEqual(await v1Rooms.json(), { rooms: [] });

  setDebloxConfig({ mode: 'custom', backendUrl: 'https://roblox.in.net' });
  assert.equal(getDebloxConfig().mode, 'custom');
  assert.equal(getDebloxConfig().backendUrl, 'https://roblox.in.net');
});

test('handles guest creation, me/session lookup, and deletion in serverless mode', async () => {
  globalThis.window.sessionStorage.removeItem('deblox.roblox.cookie');
  globalThis.window.localStorage.removeItem('deblox.guest.session');

  const createRes = await handleServerlessRobloxApi('/roblox/account/guest', {
    method: 'POST',
    body: JSON.stringify({ gender: 'boy' }),
  });
  assert.ok(createRes);
  assert.equal(createRes.status, 200);
  const created = await createRes.json();
  assert.equal(created.authenticated, true);
  assert.equal(created.isGuest, true);
  assert.equal(created.guest.gender, 'boy');
  assert.equal(created.user.id, -1);

  const meRes = await handleServerlessRobloxApi('/roblox/account/me');
  assert.ok(meRes);
  assert.equal(meRes.status, 200);
  const me = await meRes.json();
  assert.equal(me.isGuest, true);
  assert.equal(me.username, 'Guest');

  const sessRes = await handleServerlessRobloxApi('/roblox/account/session');
  assert.ok(sessRes);
  assert.equal(sessRes.status, 200);
  const sess = await sessRes.json();
  assert.equal(sess.isGuest, true);
  assert.equal(sess.userId, '-1');

  const delRes = await handleServerlessRobloxApi('/roblox/account/guest', { method: 'DELETE' });
  assert.ok(delRes);
  assert.equal(delRes.status, 200);

  const afterMe = await handleServerlessRobloxApi('/roblox/account/me');
  assert.equal(afterMe.status, 401);
});
