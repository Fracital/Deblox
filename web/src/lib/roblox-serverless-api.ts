// Serverless Roblox API adapter for Deblox.
// Maps Deblox portal routes (/roblox/*, /rcc/*) directly onto real upstream
// *.roblox.com APIs tunneled over HolyWispTransport (wispFetch).

import { wispFetch } from './wisp-fetch';
import type {
  CatalogEntry,
  MarketListing,
  TrendingEntry,
  TrendingEra,
  TrendingSort,
} from './api';

export type ServerlessFetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const CACHE_TTL_MS = 60_000;
const ROBLOX_COOKIE_SESSION_KEY = 'deblox.roblox.cookie';
const GUEST_SESSION_STORAGE_KEY = 'deblox.guest.session';

interface StoredGuestSession {
  id: number;
  username: string;
  gender: 'classic' | 'boy' | 'girl';
}

function getLocalStorageSafe(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // ignore storage errors
  }
  return null;
}

function readGuestSession(): StoredGuestSession | null {
  try {
    const ls = getLocalStorageSafe();
    if (!ls) return null;
    const raw = ls.getItem(GUEST_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGuestSession> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const id = typeof parsed.id === 'number' && Number.isFinite(parsed.id) ? parsed.id : -1;
    const username =
      typeof parsed.username === 'string' && parsed.username.trim()
        ? parsed.username.trim()
        : 'Guest';
    const gender =
      parsed.gender === 'boy' || parsed.gender === 'girl' || parsed.gender === 'classic'
        ? parsed.gender
        : 'classic';
    return { id, username, gender };
  } catch {
    return null;
  }
}

function writeGuestSession(guest: StoredGuestSession): void {
  try {
    getLocalStorageSafe()?.setItem(GUEST_SESSION_STORAGE_KEY, JSON.stringify(guest));
  } catch {
    // ignore storage errors
  }
}

function clearGuestSession(): void {
  try {
    getLocalStorageSafe()?.removeItem(GUEST_SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function guestThumbForGender(gender: StoredGuestSession['gender']): string {
  if (gender === 'boy') return '/thumbs/guest-boy.png';
  if (gender === 'girl') return '/thumbs/guest-girl.png';
  return '/thumbs/guest-classic.png';
}

function guestSessionResponse(guest: StoredGuestSession): Response {
  return jsonResponse({
    authenticated: true,
    isGuest: true,
    canTransact: false,
    userId: String(guest.id),
    accountId: guest.id,
    username: guest.username,
    displayName: guest.username,
    thumbnail: guestThumbForGender(guest.gender),
    sessionId: 'deblox-guest',
    guest: {
      id: guest.id,
      username: guest.username,
      gender: guest.gender,
    },
    user: {
      id: guest.id,
      username: guest.username,
      displayName: guest.username,
      thumbnail: guestThumbForGender(guest.gender),
    },
  });
}

interface UpstreamSortGame {
  universeId?: number;
  rootPlaceId?: number;
  name?: string;
  playerCount?: number;
  totalUpVotes?: number;
  totalDownVotes?: number;
  genre?: string;
  genreL1?: string;
  creatorName?: string;
  creatorId?: number;
  isSponsored?: boolean;
  minimumAge?: number;
  description?: string;
  visits?: number;
  maxPlayers?: number;
  created?: string;
  updated?: string;
}

interface UpstreamSort {
  sortId?: string;
  sortDisplayName?: string;
  topic?: string;
  topicId?: string;
  games?: UpstreamSortGame[];
}

interface CachedValue<T> {
  expiresAt: number;
  value: T;
}

const valueCache = new Map<string, CachedValue<unknown>>();
const inflightCache = new Map<string, Promise<unknown>>();
let exploreSessionId = '';

export function clearServerlessApiCache(): void {
  valueCache.clear();
  inflightCache.clear();
}

function getExploreSessionId(): string {
  if (exploreSessionId) return exploreSessionId;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    exploreSessionId = crypto.randomUUID();
  } else {
    exploreSessionId = `deblox-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
  return exploreSessionId;
}

function hasRobloSecurityCookie(): boolean {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return false;
    return Boolean((window.sessionStorage.getItem(ROBLOX_COOKIE_SESSION_KEY) || '').trim());
  } catch {
    return false;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function fetchJsonCached<T>(
  key: string,
  url: string,
  fetchFn: ServerlessFetchFn,
  ttlMs = CACHE_TTL_MS,
): Promise<T> {
  const now = Date.now();
  const hit = valueCache.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }
  const existing = inflightCache.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  const p = (async () => {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status} for ${url}`);
    }
    const data = (await res.json()) as T;
    valueCache.set(key, { value: data, expiresAt: Date.now() + ttlMs });
    return data;
  })();
  inflightCache.set(key, p);
  try {
    return await p;
  } finally {
    if (inflightCache.get(key) === p) {
      inflightCache.delete(key);
    }
  }
}

async function fetchGameIcons(
  universeIds: number[],
  fetchFn: ServerlessFetchFn,
): Promise<Map<number, string>> {
  const unique = Array.from(new Set(universeIds.filter((id) => Number.isFinite(id) && id > 0))).slice(0, 100);
  const out = new Map<number, string>();
  if (unique.length === 0) return out;
  const idsParam = unique.join(',');
  const url = `https://thumbnails.roblox.com/v1/games/icons?universeIds=${idsParam}&returnPolicy=PlaceHolder&size=512x512&format=Png&isCircular=false`;
  try {
    const data = await fetchJsonCached<{ data?: Array<{ targetId?: number; imageUrl?: string }> }>(
      `icons:${idsParam}`,
      url,
      fetchFn,
    );
    for (const row of data.data || []) {
      if (typeof row.targetId === 'number' && typeof row.imageUrl === 'string' && row.imageUrl) {
        out.set(row.targetId, row.imageUrl);
      }
    }
  } catch {
    // non-fatal; cards still render with real names/counts
  }
  return out;
}

async function fetchAssetThumbnails(
  assetIds: number[],
  fetchFn: ServerlessFetchFn,
): Promise<Map<number, string>> {
  const unique = Array.from(new Set(assetIds.filter((id) => Number.isFinite(id) && id > 0))).slice(0, 100);
  const out = new Map<number, string>();
  if (unique.length === 0) return out;
  const idsParam = unique.join(',');
  const url = `https://thumbnails.roblox.com/v1/assets?assetIds=${idsParam}&size=420x420&format=Png&isCircular=false`;
  try {
    const data = await fetchJsonCached<{ data?: Array<{ targetId?: number; imageUrl?: string }> }>(
      `asset-thumbs:${idsParam}`,
      url,
      fetchFn,
    );
    for (const row of data.data || []) {
      if (typeof row.targetId === 'number' && typeof row.imageUrl === 'string' && row.imageUrl) {
        out.set(row.targetId, row.imageUrl);
      }
    }
  } catch {
    // non-fatal
  }
  return out;
}

function mapUpstreamGameToCatalogEntry(
  game: UpstreamSortGame,
  iconMap: Map<number, string>,
  rank: number,
): CatalogEntry {
  const placeId = Number(game.rootPlaceId || game.universeId || 0);
  const universeId = Number(game.universeId || 0);
  const title = String(game.name || `Experience ${placeId}`);
  const upvotes = Number(game.totalUpVotes || 0);
  const downvotes = Number(game.totalDownVotes || 0);
  const activePlayers = Number(game.playerCount || 0);
  const visits = Number(game.visits || 0);
  const thumb = iconMap.get(universeId) || '';
  const nowIso = new Date().toISOString();
  return {
    placeId,
    slug: `place-${placeId}`,
    placeFile: '',
    title,
    description: String(game.description || ''),
    thumbnail: thumb,
    genre: String(game.genre || game.genreL1 || 'All'),
    tags: [],
    author: {
      accountId: Number(game.creatorId || 0),
      username: String(game.creatorName || 'Roblox'),
    },
    curatedRank: rank,
    popularityScore: activePlayers,
    upvotes,
    downvotes,
    favoritesCount: 0,
    visits,
    maxPlayers: Number(game.maxPlayers || 50),
    isPublished: true,
    activePlayers,
    activeRooms: 0,
    roomJoinPath: `/games/${placeId}`,
    updatedAt: game.updated || nowIso,
    createdAt: game.created || nowIso,
  };
}

function mapCatalogEntryToTrending(entry: CatalogEntry, rank: number, era: TrendingEra): TrendingEntry {
  const totalVotes = entry.upvotes + entry.downvotes;
  return {
    rank,
    placeId: entry.placeId,
    title: entry.title,
    creator: entry.author.username,
    creatorUserId: entry.author.accountId || null,
    era,
    genre: entry.genre,
    description: entry.description || null,
    visits: entry.visits || null,
    playing: entry.activePlayers,
    upvotes: entry.upvotes,
    downvotes: entry.downvotes,
    likeRatio: totalVotes > 0 ? Math.round((entry.upvotes / totalVotes) * 100) : null,
    favoritesCount: entry.favoritesCount || null,
    maxPlayers: entry.maxPlayers,
    iconUrl: entry.thumbnail || null,
    thumbnailUrl: entry.thumbnail || null,
    source: 'roblox-upstream',
  };
}

async function fetchExploreSorts(fetchFn: ServerlessFetchFn): Promise<UpstreamSort[]> {
  const sid = getExploreSessionId();
  const url = `https://apis.roblox.com/explore-api/v1/get-sorts?sessionId=${encodeURIComponent(sid)}&device=computer&country=all`;
  const data = await fetchJsonCached<{ sorts?: Array<UpstreamSort & { contentType?: string }> }>(
    'explore:sorts',
    url,
    fetchFn,
  );
  const rawSorts = Array.isArray(data.sorts) ? data.sorts : [];
  const gameSorts: UpstreamSort[] = rawSorts.filter(
    (s) => s.contentType === 'Games' || (Array.isArray(s.games) && s.games.length > 0),
  );
  // Hydrate any game sort missing inline games via get-sort-content.
  await Promise.all(
    gameSorts.map(async (s, idx) => {
      if (Array.isArray(s.games) && s.games.length > 0) return;
      if (!s.sortId) return;
      try {
        const contentUrl = `https://apis.roblox.com/explore-api/v1/get-sort-content?sessionId=${encodeURIComponent(sid)}&sortId=${encodeURIComponent(s.sortId)}&device=computer&country=all`;
        const content = await fetchJsonCached<{ games?: UpstreamSortGame[] }>(
          `explore:sort:${s.sortId}`,
          contentUrl,
          fetchFn,
        );
        if (Array.isArray(content.games)) {
          gameSorts[idx] = { ...s, games: content.games };
        }
      } catch {
        // leave sort empty if sort content fails
      }
    }),
  );
  return gameSorts;
}

const UPSTREAM_SORT_ALIASES: Record<string, string> = {
  'top-trending': 'recommended',
  'top-playing-now': 'top_playing',
  'fun-with-friends': 'top_rated',
  'up-and-coming': 'up_and_coming',
  'top-revisited': 'continue',
};

async function handleOmniBundle(fetchFn: ServerlessFetchFn): Promise<Response> {
  const sorts = await fetchExploreSorts(fetchFn);
  const allGames: UpstreamSortGame[] = [];
  for (const s of sorts) {
    for (const g of s.games || []) {
      allGames.push(g);
    }
  }
  const iconMap = await fetchGameIcons(
    allGames.map((g) => Number(g.universeId || 0)),
    fetchFn,
  );
  const gameMeta: Record<string, Record<string, unknown>> = {};
  const mappedSorts: Array<Record<string, unknown>> = [];

  for (const s of sorts) {
    const rawId = String(s.sortId || 'popular');
    const mappedId = UPSTREAM_SORT_ALIASES[rawId] || rawId;
    const recommendationList: Array<{ contentType: string; contentId: number; contentStringId: string }> = [];
    for (const g of s.games || []) {
      const placeId = Number(g.rootPlaceId || g.universeId || 0);
      const universeId = Number(g.universeId || 0);
      if (placeId <= 0) continue;
      const key = String(placeId);
      if (!gameMeta[key]) {
        const up = Number(g.totalUpVotes || 0);
        const down = Number(g.totalDownVotes || 0);
        const totalVotes = up + down;
        const iconUrl = iconMap.get(universeId) || '';
        gameMeta[key] = {
          universeId,
          rootPlaceId: placeId,
          placeId,
          name: String(g.name || `Experience ${placeId}`),
          creator: String(g.creatorName || 'Roblox'),
          creatorUserId: Number(g.creatorId || 0),
          era: 'all',
          year: 0,
          genre: String(g.genre || g.genreL1 || 'All'),
          description: String(g.description || ''),
          playerCount: Number(g.playerCount || 0),
          visits: Number(g.visits || 0),
          totalUpVotes: up,
          totalDownVotes: down,
          favoritesCount: 0,
          maxPlayers: Number(g.maxPlayers || 50),
          likeRatio: totalVotes > 0 ? Math.round((up / totalVotes) * 100) : null,
          iconUrl,
          thumbnailUrl: iconUrl,
          hasUncopylocked: false,
          isSponsored: Boolean(g.isSponsored),
        };
      }
      recommendationList.push({
        contentType: 'Game',
        contentId: placeId,
        contentStringId: key,
      });
    }
    const topic = String(s.sortDisplayName || s.topic || rawId);
    mappedSorts.push({
      topic,
      topicId: mappedId,
      sort: rawId,
      treatmentType: 'Carousel',
      recommendationList,
      nextPageTreatmentType: null,
      numberOfRows: 1,
    });
  }

  return jsonResponse({
    pageType: 'Home',
    requestId: getExploreSessionId(),
    generatedAt: Date.now(),
    sorts: mappedSorts,
    contentMetadata: {
      Game: gameMeta,
    },
    activeRooms: [],
    user: null,
    nextPageToken: null,
    isSessionExpired: false,
  });
}

async function handleCatalogHome(fetchFn: ServerlessFetchFn): Promise<Response> {
  const sorts = await fetchExploreSorts(fetchFn);
  const allGames: UpstreamSortGame[] = [];
  for (const s of sorts) {
    for (const g of s.games || []) {
      allGames.push(g);
    }
  }
  const iconMap = await fetchGameIcons(
    allGames.map((g) => Number(g.universeId || 0)),
    fetchFn,
  );
  const mappedSorts = sorts.map((s) => ({
    title: String(s.sortDisplayName || s.topic || s.sortId || 'Experiences'),
    sort: String(s.sortId || 'popular'),
    entries: (s.games || []).map((g, i) => mapUpstreamGameToCatalogEntry(g, iconMap, i + 1)),
  }));
  const flatEntries = mappedSorts.flatMap((s) => s.entries);
  return jsonResponse({ sorts: mappedSorts, entries: flatEntries });
}

async function handleCatalogEntries(params: URLSearchParams, fetchFn: ServerlessFetchFn): Promise<Response> {
  const sort = params.get('sort') || 'popular';
  const limit = Math.max(1, Math.min(100, Number(params.get('limit') || 30)));
  const sorts = await fetchExploreSorts(fetchFn);
  const allGames: UpstreamSortGame[] = [];
  const seen = new Set<number>();
  for (const s of sorts) {
    for (const g of s.games || []) {
      const uid = Number(g.universeId || g.rootPlaceId || 0);
      if (uid > 0 && !seen.has(uid)) {
        seen.add(uid);
        allGames.push(g);
      }
    }
  }
  const iconMap = await fetchGameIcons(
    allGames.map((g) => Number(g.universeId || 0)),
    fetchFn,
  );
  let entries = allGames.map((g, i) => mapUpstreamGameToCatalogEntry(g, iconMap, i + 1));
  if (sort === 'popular' || sort === 'most_playing') {
    entries = entries.sort((a, b) => b.activePlayers - a.activePlayers);
  } else if (sort === 'top_rated') {
    entries = entries.sort((a, b) => (b.upvotes - b.downvotes) - (a.upvotes - a.downvotes));
  }
  entries = entries.slice(0, limit);
  return jsonResponse({
    sort,
    limit,
    entries,
    hasMore: false,
    nextCursor: null,
  });
}

async function handleTrending(params: URLSearchParams, fetchFn: ServerlessFetchFn): Promise<Response> {
  const era = (params.get('era') || 'all') as TrendingEra;
  const sort = (params.get('sort') || 'trending') as TrendingSort;
  const page = Math.max(1, Number(params.get('page') || 1));
  const limit = Math.max(1, Math.min(100, Number(params.get('limit') || 24)));

  const sorts = await fetchExploreSorts(fetchFn);
  const allGames: UpstreamSortGame[] = [];
  const seen = new Set<number>();
  for (const s of sorts) {
    for (const g of s.games || []) {
      const uid = Number(g.universeId || g.rootPlaceId || 0);
      if (uid > 0 && !seen.has(uid)) {
        seen.add(uid);
        allGames.push(g);
      }
    }
  }
  const iconMap = await fetchGameIcons(
    allGames.map((g) => Number(g.universeId || 0)),
    fetchFn,
  );
  let catalog = allGames.map((g, i) => mapUpstreamGameToCatalogEntry(g, iconMap, i + 1));
  if (sort === 'most_playing' || sort === 'trending') {
    catalog = catalog.sort((a, b) => b.activePlayers - a.activePlayers);
  } else if (sort === 'top_rated') {
    catalog = catalog.sort((a, b) => (b.upvotes - b.downvotes) - (a.upvotes - a.downvotes));
  } else if (sort === 'top_visits') {
    catalog = catalog.sort((a, b) => b.visits - a.visits);
  }
  const start = (page - 1) * limit;
  const slice = catalog.slice(start, start + limit);
  const entries = slice.map((c, i) => mapCatalogEntryToTrending(c, start + i + 1, era));
  return jsonResponse({
    era,
    sort,
    page,
    limit,
    total: catalog.length,
    hasMore: start + limit < catalog.length,
    generatedAt: new Date().toISOString(),
    entries,
  });
}

async function handleCatalogSearch(params: URLSearchParams, fetchFn: ServerlessFetchFn): Promise<Response> {
  const q = (params.get('q') || '').trim();
  const limit = Math.max(1, Math.min(50, Number(params.get('limit') || 24)));
  const sid = getExploreSessionId();
  const url = `https://apis.roblox.com/search-api/omni-search?searchQuery=${encodeURIComponent(q)}&sessionId=${encodeURIComponent(sid)}`;
  const data = await fetchJsonCached<{
    searchResults?: Array<{
      contentGroupType?: string;
      contents?: UpstreamSortGame[];
    }>;
  }>(`omni:${q}`, url, fetchFn);
  const games: UpstreamSortGame[] = [];
  for (const grp of data.searchResults || []) {
    for (const item of grp.contents || []) {
      games.push(item);
    }
  }
  const iconMap = await fetchGameIcons(
    games.map((g) => Number(g.universeId || 0)),
    fetchFn,
  );
  const entries = games.slice(0, limit).map((g, i) => mapUpstreamGameToCatalogEntry(g, iconMap, i + 1));
  return jsonResponse({
    limit,
    offset: 0,
    entries,
    hasMore: false,
  });
}

async function handleSingleGameEntry(placeId: string, fetchFn: ServerlessFetchFn): Promise<Response> {
  const pid = Number(placeId);
  if (!Number.isFinite(pid) || pid <= 0) {
    return jsonResponse({ error: 'invalid_place_id' }, 400);
  }
  const uniRes = await fetchJsonCached<{ universeId?: number }>(
    `place-uni:${pid}`,
    `https://apis.roblox.com/universes/v1/places/${pid}/universe`,
    fetchFn,
  );
  const universeId = Number(uniRes.universeId || 0);
  if (!universeId) {
    return jsonResponse({ error: 'place_not_found' }, 404);
  }
  const gamesData = await fetchJsonCached<{ data?: Array<Record<string, unknown>> }>(
    `games:${universeId}`,
    `https://games.roblox.com/v1/games?universeIds=${universeId}`,
    fetchFn,
  );
  const row = gamesData.data?.[0];
  if (!row) {
    return jsonResponse({ error: 'game_not_found' }, 404);
  }
  const iconMap = await fetchGameIcons([universeId], fetchFn);
  const creator = (row.creator && typeof row.creator === 'object' ? row.creator : {}) as Record<string, unknown>;
  const entry = mapUpstreamGameToCatalogEntry(
    {
      universeId,
      rootPlaceId: Number(row.rootPlaceId || pid),
      name: String(row.name || `Experience ${pid}`),
      description: String(row.description || ''),
      playerCount: Number(row.playing || 0),
      visits: Number(row.visits || 0),
      maxPlayers: Number(row.maxPlayers || 50),
      genre: String(row.genre || 'All'),
      creatorName: String(creator.name || 'Roblox'),
      creatorId: Number(creator.id || 0),
      created: typeof row.created === 'string' ? row.created : undefined,
      updated: typeof row.updated === 'string' ? row.updated : undefined,
    },
    iconMap,
    1,
  );
  return jsonResponse(entry);
}

async function handleMarketListings(params: URLSearchParams, fetchFn: ServerlessFetchFn): Promise<Response> {
  const limitRaw = Number(params.get('limit') || 30);
  const limit = [10, 28, 30].includes(limitRaw) ? limitRaw : 30;
  const qs = new URLSearchParams({ Category: '1', Limit: String(limit) });
  const keyword = (params.get('q') || '').trim();
  if (keyword) qs.set('Keyword', keyword);
  const cursor = (params.get('cursor') || '').trim();
  if (cursor) qs.set('Cursor', cursor);

  const url = `https://catalog.roblox.com/v1/search/items/details?${qs.toString()}`;
  const data = await fetchJsonCached<{
    nextPageCursor?: string | null;
    data?: Array<Record<string, unknown>>;
  }>(`catalog:${qs.toString()}`, url, fetchFn);
  const items = Array.isArray(data.data) ? data.data : [];
  const assetIds = items.map((it) => Number(it.id || 0)).filter((id) => id > 0);
  const thumbMap = await fetchAssetThumbnails(assetIds, fetchFn);
  const nowIso = new Date().toISOString();

  const listings: MarketListing[] = items.map((it) => {
    const id = Number(it.id || 0);
    const price = Number(it.price ?? it.lowestPrice ?? 0);
    const restrictions = Array.isArray(it.itemRestrictions) ? (it.itemRestrictions as string[]) : [];
    return {
      listingId: id,
      sellerAccountId: Number(it.creatorTargetId || 0),
      itemType: String(it.itemType || 'Asset'),
      placeId: 0,
      itemKey: `asset-${id}`,
      title: String(it.name || `Item ${id}`),
      category: String(it.assetType || 'Avatar'),
      subcategory: '',
      description: String(it.description || ''),
      thumbnail: thumbMap.get(id) || '',
      isLimited: restrictions.includes('Limited') || restrictions.includes('LimitedUnique'),
      priceUnits: Number.isFinite(price) ? price : 0,
      quantityTotal: Number(it.unitsAvailableForConsumption || 1),
      quantityRemaining: Number(it.unitsAvailableForConsumption || 1),
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  });

  return jsonResponse({
    sort: params.get('sort') || 'relevance',
    limit,
    listings,
    hasMore: Boolean(data.nextPageCursor),
    nextCursor: data.nextPageCursor ?? null,
  });
}

async function handleAccountSession(fetchFn: ServerlessFetchFn): Promise<Response> {
  if (!hasRobloSecurityCookie()) {
    const guest = readGuestSession();
    if (guest) return guestSessionResponse(guest);
    return jsonResponse({ authenticated: false, user: null }, 401);
  }
  const user = await fetchJsonCached<{ id: number; name: string; displayName?: string }>(
    'auth:me',
    'https://users.roblox.com/v1/users/authenticated',
    fetchFn,
    30_000,
  );
  if (!user || typeof user.id !== 'number') {
    const guest = readGuestSession();
    if (guest) return guestSessionResponse(guest);
    return jsonResponse({ authenticated: false, user: null }, 401);
  }
  let thumbnail = '';
  try {
    const thumbRes = await fetchJsonCached<{ data?: Array<{ imageUrl?: string }> }>(
      `avatar-headshot:${user.id}`,
      `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${user.id}&size=150x150&format=Png&isCircular=false`,
      fetchFn,
    );
    thumbnail = thumbRes.data?.[0]?.imageUrl || '';
  } catch {
    // non-fatal
  }
  return jsonResponse({
    authenticated: true,
    isGuest: false,
    userId: String(user.id),
    accountId: user.id,
    username: user.name,
    displayName: user.displayName || user.name,
    thumbnail,
    sessionId: 'roblox-upstream',
  });
}

async function handleFriends(fetchFn: ServerlessFetchFn): Promise<Response> {
  if (!hasRobloSecurityCookie()) {
    return jsonResponse({ data: [] });
  }
  const user = await fetchJsonCached<{ id: number; name: string }>(
    'auth:me',
    'https://users.roblox.com/v1/users/authenticated',
    fetchFn,
    30_000,
  );
  if (!user || typeof user.id !== 'number') {
    return jsonResponse({ data: [] });
  }
  const friendsRes = await fetchJsonCached<{ data?: Array<Record<string, unknown>> }>(
    `friends:${user.id}`,
    `https://friends.roblox.com/v1/users/${user.id}/friends`,
    fetchFn,
    30_000,
  );
  const data = (friendsRes.data || []).map((f) => ({
    id: Number(f.id || 0),
    name: String(f.name || ''),
    displayName: String(f.displayName || f.name || ''),
    thumbnail: '',
    presence: f.isOnline ? 'online' : 'offline',
    roomId: '',
    lastLocation: '',
    isOnline: Boolean(f.isOnline),
    userPresenceType: f.isOnline ? 1 : 0,
    placeId: 0,
  }));
  return jsonResponse({ data });
}

async function handleBalance(fetchFn: ServerlessFetchFn): Promise<Response> {
  if (!hasRobloSecurityCookie()) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }
  const user = await fetchJsonCached<{ id: number }>(
    'auth:me',
    'https://users.roblox.com/v1/users/authenticated',
    fetchFn,
    30_000,
  );
  const currency = await fetchJsonCached<{ robux?: number }>(
    `currency:${user.id}`,
    `https://economy.roblox.com/v1/users/${user.id}/currency`,
    fetchFn,
    30_000,
  );
  return jsonResponse({
    accountId: user.id,
    balanceUnits: Number(currency.robux || 0),
    updatedAt: new Date().toISOString(),
    ledger: [],
  });
}

export async function handleServerlessRobloxApi(
  path: string,
  _init: RequestInit = {},
  fetchFn: ServerlessFetchFn = wispFetch,
): Promise<Response | null> {
  let parsed: URL;
  try {
    parsed = new URL(path, 'https://deblox.local');
  } catch {
    return null;
  }
  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  const params = parsed.searchParams;

  try {
    // RCC rooms / places are unavailable without a custom backend.
    if (pathname === '/rcc/rooms' || pathname === '/v1/rcc/rooms') {
      return jsonResponse({ rooms: [] });
    }
    if (pathname === '/rcc/places' || pathname === '/v1/rcc/places') {
      return jsonResponse({ places: [] });
    }

    // Discovery / Home / Trending / Catalog Entries
    if (pathname === '/roblox/omni-bundle') {
      return await handleOmniBundle(fetchFn);
    }
    if (pathname === '/roblox/catalog/home') {
      return await handleCatalogHome(fetchFn);
    }
    if (pathname === '/roblox/catalog/entries') {
      return await handleCatalogEntries(params, fetchFn);
    }
    if (pathname === '/roblox/trending') {
      return await handleTrending(params, fetchFn);
    }
    if (pathname === '/roblox/catalog/search') {
      return await handleCatalogSearch(params, fetchFn);
    }
    const singleEntryMatch = pathname.match(/^\/roblox\/catalog\/entries\/(\d+)$/);
    if (singleEntryMatch) {
      return await handleSingleGameEntry(singleEntryMatch[1], fetchFn);
    }
    if (pathname === '/roblox/catalog/favorites/me') {
      return jsonResponse({ entries: [] });
    }

    // Market / Avatar Shop
    if (pathname === '/roblox/market/listings') {
      return await handleMarketListings(params, fetchFn);
    }
    if (pathname === '/roblox/market/balances/me') {
      return await handleBalance(fetchFn);
    }
    if (pathname === '/roblox/market/ownership/me') {
      return jsonResponse({ accountId: 0, items: [] });
    }
    if (pathname === '/roblox/market/trade-offers/inbound/count') {
      return jsonResponse({ count: 0 });
    }
    if (pathname === '/roblox/tix/balance') {
      return jsonResponse({ balance: 0, balanceUnits: 0 });
    }
    if (pathname === '/roblox/tix/daily/status') {
      return jsonResponse({ claimedToday: false, streak: 0 });
    }

    // Account / Session & Guest mode
    if (pathname === '/roblox/account/guest') {
      const method = (_init.method || 'GET').toUpperCase();
      if (method === 'DELETE') {
        clearGuestSession();
        return jsonResponse({ ok: true });
      }
      if (method === 'POST') {
        let gender: StoredGuestSession['gender'] = 'classic';
        if (typeof _init.body === 'string' && _init.body.trim()) {
          try {
            const parsedBody = JSON.parse(_init.body) as { gender?: unknown };
            if (
              parsedBody.gender === 'boy' ||
              parsedBody.gender === 'girl' ||
              parsedBody.gender === 'classic'
            ) {
              gender = parsedBody.gender;
            }
          } catch {
            // keep default
          }
        }
        const existing = readGuestSession();
        const guest: StoredGuestSession = {
          id: existing ? existing.id : -1,
          username: existing ? existing.username : 'Guest',
          gender,
        };
        writeGuestSession(guest);
        return guestSessionResponse(guest);
      }
      const existing = readGuestSession();
      if (existing) return guestSessionResponse(existing);
      return jsonResponse({ authenticated: false, isGuest: false, user: null });
    }
    if (pathname === '/roblox/account/session' || pathname === '/roblox/account/me') {
      return await handleAccountSession(fetchFn);
    }

    // Social
    if (pathname === '/roblox/social/friends' || pathname === '/roblox/social/friends/online') {
      return await handleFriends(fetchFn);
    }
    if (
      pathname === '/roblox/social/friends/count' ||
      pathname === '/roblox/social/notifications/unread-count' ||
      pathname === '/roblox/social/messages/unread-count'
    ) {
      return jsonResponse({ count: 0 });
    }
    if (pathname === '/roblox/social/friends/requests') {
      return jsonResponse({ data: [] });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Upstream Wisp request failed';
    return jsonResponse({ error: msg }, 502);
  }

  return null;
}
