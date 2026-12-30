# Fracital/Deblox

Deblox is the modernized C11/C++17 engine, web portal, and Web Studio workspace
derived from the 2016 Roblox client source tree (`deblox-2016`) and the holyWisp
runtime components. The same static web build runs either against a Wisp relay
with upstream accounts or against a self-hosted backend API.

## Repository Layout

- `engine/` - Native and WASM engine sources.
  - `engine/src/` - Sandboxed deterministic Luau VM (`luau_vm.c`, `luau_bridge.cpp`,
    `luau_roblox_api.c`, `luau_upstream/`), fixed-timestep 3D physics (`physics.c`),
    pack/lobby/legacy client modules (`hwpk.c`, `lobby_orch.c`, `legacy_client.c`),
    and Studio parity helpers (`studio_parity.c`).
  - `engine/apps/` - First-party RCC room server and web service modules
    (`rcc_rooms.c`, `rcc_place_xml.c`, `rcc_rooms_aoi.c`, `rcc_motion.c`,
    `roblox_accounts.c`, `roblox_catalog.c`, `roblox_web.c`, `roblox_portal.c`,
    and related endpoints).
  - `engine/common/` - Portable networking, crypto, event loop backends
    (`loop_epoll.c`, `loop_kqueue.c`, `loop_select.c`), platform shims
    (`sys_linux.c`, `sys_linux_crypt.c`, `sys_darwin.c`, `sys_win32.c`),
    WebSocket (`ws.c`), and Wisp (`wisp.c`) codecs.
  - `engine/include/holywisp/` - Public C headers for engine, platform, and app ABIs.
- `web/` - Static Astro portal (`astro` `^7.5.2`), browser Studio UI, renderer, and
  precompiled WASM modules under `web/public/studio-wasm/`.
  - `web/src/lib/deblox-config.ts` - Dual Backend Mode runtime configuration.
  - `web/src/pages/` - Portal routes (`index.astro`, `studio.astro`, `catalog.astro`,
    `games/`, `home.astro`, `login.astro`, `play-frame.astro`, and others).
  - `web/src/roblox-renderer/` - WebGL/2D renderer and RBXLX loader.
  - `web/scripts/studio-parity-gate.py` - Parity gate script with
    `web/scripts/studio-parity-gate.json`.
  - `web/tests/` - Node test suite (`deblox-config.test.mjs`,
    `studio-reflection-parity.test.mjs`, `studio-script-actions.test.mjs`).
- `assets/deblox-2016/` - Static reference assets extracted from `deblox-2016`:
  - `fonts/` (73 files, including TTF fonts, `.font` descriptors, character `.rbxm`/`.rbxmx`,
    and composite `.mesh` files)
  - `textures/` (107 files)
  - `sky/` (12 JPEG skybox, sun, moon, and lensflare textures)
  - `particles/` (6 `.particle` definitions)
  - `ReflectionMetadata.xml` (4224 lines, 692 `<Item class=...>` entries, matching
    `deblox-2016/ClientBase/ReflectionMetadata.xml`)
- `docs/` - Architecture, platform matrix, and parity/reverse-engineering documentation.
- `.github/workflows/` - GitHub Actions definitions (`ci.yml` and `deploy-pages.yml`).

## Dual Backend Modes

`web/src/lib/deblox-config.ts` lets one static Astro build switch backend targets
at runtime without rebuilding:

- `serverless` (default): `mode: 'serverless'`, `backendUrl: ''`,
  `wispRelayUrl: 'https://anura.pro/'`. API paths stay relative, and
  `resolveAuthMode()` returns `'upstream-wisp'`.
- `custom`: `mode: 'custom'` with a configured `backendUrl`. `resolveApiUrl(path)`
  prefixes relative paths with `backendUrl`, and `resolveAuthMode()` returns
  `'fracital-central'`.

Built-in presets in `DEFAULT_DEBLOX_PRESETS`:

- `robloxInNet`: `https://roblox.in.net`
- `robloxCom`: `https://roblox.com`
- `fracital`: `https://fracit.al`

Switch at runtime via URL parameters (for example `?backend=https://fracit.al` or
`?backend=serverless&wisp=wss://relay.example.com/`), `window.__DEBLOX_CONFIG__`,
or `window.setDebloxConfig(...)` (persisted to `localStorage['deblox.config']`).

## One-line native installer

Install `deblox-rcc`, `deblox-native` (when built), and the `deblox` wrapper
on Linux or macOS (`x86_64` / `arm64`) with a single command:

```bash
curl -fsSL https://deblox.pages.dev/install.sh | sh
```

Useful flags:

- `--dry-run`: preview actions without cloning, building, or installing.
- `--prefix <dir>`: install prefix (default `$HOME/.local`).
- `--src <dir>`: source checkout directory (default `$HOME/.local/share/deblox/src`).
- `--no-build`: skip building and self-tests (install existing artifacts).

Links:

- Installer script: <https://deblox.pages.dev/install.sh>
- Repository: <https://github.com/Fracital/Deblox>

## Quick Start

Use `bun` and `node` for web tasks (this repository does not use `npm` or `npx`).

Web dependencies, tests, and static build:

```bash
cd web
bun install
node --test tests/deblox-config.test.mjs
bunx astro build
```

Local Astro dev server and preview:

```bash
cd web
bun run dev
bun run preview
```

Native engine build and self-test (matches `.github/workflows/ci.yml`):

```bash
cmake -S engine -B build/release -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build/release -j3
./build/release/deblox-rcc --self-test
```

Emscripten WASM configure check (matches the `wasm-check` job in `.github/workflows/ci.yml`):

```bash
emcmake cmake -S engine -B build/wasm -G Ninja -DCMAKE_BUILD_TYPE=Release -DDEBLOX_TARGET=wasm32
```

Note: `engine/CMakeLists.txt` is currently being added alongside the CI workflow.
The `cmake` commands above require `engine/CMakeLists.txt` to be present in the tree.

## Documentation

- [docs/PLATFORM_MATRIX.md](docs/PLATFORM_MATRIX.md) - Cross-platform build targets, toolchains, status, and missing layers.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) - Engine, web, asset, config precedence, and auth mode architecture.
- [docs/PARITY_AND_RE.md](docs/PARITY_AND_RE.md) - `deblox-2016` subsystem parity, API gaps, and IDA Pro RE checklist.
