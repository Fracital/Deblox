
## 2026-12-30 - Deblox homepage empty + invented Classic 2006-2014 shelves
- What went wrong: Default Wisp relay pointed at `https://anura.pro/` (returns HTTP 200 HTML, not WS 101), `home.astro` kept invented `Classic 2006-2014` and `All Playable Experiences` sections and filtered every shelf through `playableOnly()`, `render.ts` blocked `https://*.rbxcdn.com` thumbnails, and `omni_bundle.ts` bypassed serverless mode.
- Symptom: `https://deblox.pages.dev/home/` rendered all shelves empty ("No playable experiences available right now.") plus an invented `Classic 2006-2014` shelf.
- Root cause: Unverified public Wisp default, leftover local-RCC filtering/era shelves from the static copy, and missing `/roblox/omni-bundle` adapter filtering out `contentType: "Filters"`.
- Fix: Switched default relay to `https://holywisp.fracit.al/` (fallback `wss://wispbaby.fracit.al/`), auto-upgraded stored `anura.pro`, allowed `https://*.rbxcdn.com` in `isSafeSameOriginImg()`, added `/roblox/omni-bundle` ignoring `Filters`, removed `Classic 2006-2014` / `All Playable` / `Era` shelves and `playableOnly()` filtering, and preserved real upstream player counts and ratings.
- Prevention: Always verify WebSocket `101` upgrade responses for default relays and assert rendered dist HTML has zero invented shelves or local-RCC-only filters in serverless mode.
