# Deblox Architecture

Deblox splits execution across three directories: `engine/` (C11/C++17 simulation
and server runtime), `web/` (static Astro portal and browser Web Studio), and
`assets/deblox-2016/` (reference assets and reflection metadata).

## 1. Engine (`engine/`)

The engine has zero external runtime dependencies beyond libc and pthreads
(with optional platform libraries such as `libcrypt` on Linux for hashed passwords).

### Core Simulation (`engine/src/`)

- **Luau VM (`luau_vm.h`, `luau_vm.c`, `luau_bridge.cpp`, `luau_upstream/`)**
  - Single-threaded, sandboxed, deterministic VM per instance (`hw_luau_vm`).
  - Integrates upstream Luau (`Ast/`, `Bytecode/`, `Common/`, `Compiler/`, `VM/`)
    through `luau_bridge.cpp`.
  - Default limits: `HW_LUAU_DEFAULT_STEP_BUDGET` (`100000`),
    `HW_LUAU_DEFAULT_MEM_LIMIT` (2 MiB), `HW_LUAU_DEFAULT_SEED`
    (`0x5EED123456789ABCULL`).
  - Deterministic simulation clock (`hw_luau_vm_set_tick`, `hw_luau_vm_sim_time`,
    `hw_luau_vm_dt`); never reads wall clock for script ticks.
  - Coroutine yielding and scheduling for `wait`, `task.wait`, and `Signal:Wait`.
  - Deterministic math helpers (`hw_luau_sqrt`, `hw_luau_sin`, `hw_luau_cos`,
    `hw_luau_tan`, `hw_luau_atan2`, `hw_luau_floor`, `hw_luau_ceil`,
    `hw_luau_fmod`, `hw_luau_pow`).
  - Roblox API bindings live in `luau_roblox_api.c` / `luau_roblox_api.h`.
- **Physics (`physics.h`, `physics.c`)**
  - Fixed-timestep 3D rigid body world (`hw_physics_world`), default step
    `1/60 s` (`HW_PHYSICS_DEFAULT_FIXED_DT`).
  - Supports generic gravity (`-9.81f`) and Roblox gravity (`-196.2f` via
    `hw_physics_config_roblox`).
  - Pre-allocated slabs in `hw_physics_world_init()` for allocation-free steady state:
    default `1024` max bodies, `4096` spatial hash buckets, cell size `4.0f`,
    `8` solver iterations.
  - Broadphase spatial hash grid, AABB/sphere narrowphase, sequential-impulse solver
    with restitution, Coulomb friction, resting-contact settling, begin/end overlap
    callbacks, raycasts (`hw_physics_world_raycast_params`), sphere sweeps
    (`hw_physics_world_sweep_sphere`), overlap queries, and radial explosions.
  - O(1) open-addressed `instance_ref` lookup table for Roblox `BasePart` mapping.
- **Packaging and Parity (`hwpk.c`, `lobby_orch.c`, `legacy_client.c`, `studio_parity.c`)**
  - Handles asset packaging, lobby orchestration, legacy script extraction, and
    Studio parity diagnostics.

### RCC Rooms and Service Modules (`engine/apps/`)

- **Room Server (`rcc_rooms.h`, `rcc_rooms.c`, `rcc_rooms_aoi.c`, `rcc_motion.c`)**
  - Implements the `use rcc_rooms;` app module (`hw_app_rcc_rooms_v1`).
  - `wt-relay` frame codec: `[type u8][id u32 BE][payload]` with frame types
    `HW_RCC_T_DGRAM` (1) through `HW_RCC_T_CANCEL` (7).
  - Per-stream channel framing: 7-byte header followed by `[u32 BE: bit31 flag | len][body]`.
  - Limits: `HW_RCC_MAX_ROOMS` (`128`), `HW_RCC_MAX_PLAYERS` (`4096`, default `1024`),
    `HW_RCC_MAX_STREAMS` (`64`), `HW_RCC_MAX_SERVICES` (`128`),
    `HW_RCC_MAX_UPLOAD_BODY` (64 MiB).
  - Binary `.rbxl`/`.rbxm` parser covering property types `0x01` through `0x22`,
    schema loader (`schema.json`), bit-level reader/writer, join-batch replicator
    (`0xba 0x16 0x04` and optional ProtectedString bytecode dictionary
    `0xba 0x16 0x01`), template replay loader, and 30 Hz AOI tick
    (`hw_rcc_rooms_tick`).
  - `ID_PHYSICS` (`0xa1`) datagram parser and HRP ref remapper, plus structural
    `0xba` animation relay and `0xdd` Tool equip/unequip classifier.
  - Security guards: `hw_rcc_same_origin` for WebSocket upgrades and
    `hw_rcc_resolve_place_path` to block traversal/symlink escapes.
- **XML Place Loader (`rcc_place_xml.h`, `rcc_place_xml.c`)**
  - Streaming XML parser for `.rbxlx`, `.rbxmx`, and legacy 2004-2013 XML
    `.rbxl`/`.rbxm` files using a fixed 64 KiB I/O buffer.
  - Populates the same `hw_rcc_place` struct as the binary loader.
- **Portal and Economy Modules (`engine/apps/roblox_*.c`)**
  - Accounts, admin, API compatibility, archive, asset auth, block streaming,
    catalog, creator, fetch, framework, health, hwpk serving, krunk integration,
    market, omni bundle, party, portal, tix, toolbox, trending, voice, and web.

### Common Runtime (`engine/common/`)

- Event loop backends behind `loop_backend.h`: `loop_epoll.c` (Linux),
  `loop_kqueue.c` (macOS), `loop_select.c` (fallback/Windows).
- OS shims: `sys_linux.c`, `sys_linux_crypt.c`, `sys_darwin.c`, `sys_win32.c`.
- Crypto and transport: `aead.c`, `sha1.c`, `sha256.c`, `sha512.c`, `blake2b.c`,
  `p256.c`, `x25519.c`, `ed25519_verify.c`, `cert.c`, `ws.c`, `wisp.c`, `thttp.c`,
  `warp.c`, `dns.c`, `resolver.c`, `sandbox_linux.c`, `sandbox_stub.c`.

## 2. Web Portal and Studio (`web/`)

- **Astro Static Site (`web/astro.config.mjs`)**
  - `output: 'static'`, `base: '/'`, `build.format: 'directory'`,
    `site: 'https://roblox.int.eli.gift'`.
  - Deployed to Cloudflare Pages (`web/dist`, project `deblox`, branch `main`).
- **Pages (`web/src/pages/`)**
  - Portal pages: `index.astro`, `home.astro`, `catalog.astro`, `charts.astro`,
    `communities.astro`, `create.astro`, `download.astro`, `games/`, `inventory.astro`,
    `login.astro`, `signup.astro`, `logout.astro`, `party.astro`, `trades.astro`,
    `transactions.astro`, `robux.astro`, `tix.astro`, `admin.astro`.
  - Studio and player pages: `studio.astro`, `studioc.astro`, `studiomac.astro`,
    `studiowin.astro`, `play-frame.astro`.
- **Web Studio Modules (`web/src/lib/studio-*.ts`)**
  - Ribbon, panels, docking/menus, modals, viewport, WebGL viewport, terrain engine,
    RBXLX/mesh importers, toolbox, syntax coloring, script actions, reflection
    integration, visualization modes, and WASM UI bridge.
- **Renderer (`web/src/roblox-renderer/`)**
  - `gfx-core/`, `gfx-render/`, `gui-draw.ts`, `mount.ts`, and `rbxlx-loader.ts`.
- **WASM Runtime (`web/public/studio-wasm/`)**
  - Prebuilt artifacts served statically (with Brotli `.br` siblings where present):
    - `studio_luau.wasm` (+ `studio_luau.js`, `.br`)
    - `studio_decomp.wasm` (+ `.br`)
    - `luau_lift.wasm` (+ `luau_lift.js`)
    - `kiemfp_core.wasm` (+ `kiemfp_core.js`, `.br`)
    - `studio_boot_module.luau`

## 3. Reference Assets (`assets/deblox-2016/`)

Extracted from `deblox-2016` for consistent rendering and reflection metadata:

- `fonts/` (73 files): TTFs (`arial.ttf`, `arialbd.ttf`, `SourceSansPro-*.ttf`),
  `.font` descriptors, `.fnt` bitmap fonts, `fonts.dds`, `gamecontrollerdb.txt`,
  `LoadingScript.lua`, `safechat.xml`, character rigs (`character.rbxm`,
  `character3.rbxm`, `characterR15.rbxm`, `characterCameraScript.rbxmx`,
  `characterControlScript.rbxmx`), humanoid animation/sound `.rbxm`/`.rbxmx`,
  and head/limb/composite `.mesh` files.
- `textures/` (107 files): UI, decal, surface, and material textures.
- `sky/` (12 files): `null_plainsky512_{bk,dn,ft,lf,rt,up}.jpg`, `skyspheremap.jpg`,
  `sun.jpg`, `sun-rays.jpg`, `moon.jpg`, `moon-alpha.jpg`, `lensflare.jpg`.
- `particles/` (6 files): `explosion.particle`, `fire.particle`,
  `forceFieldBeam.particle`, `forceFieldRadial.particle`, `smoke.particle`,
  `sparkles.particle`.
- `ReflectionMetadata.xml`: 4224 lines, 692 `<Item class=...>` entries (identical
  line count to `deblox-2016/ClientBase/ReflectionMetadata.xml`).

## 4. Dual Backend Config Precedence

Implemented in `web/src/lib/deblox-config.ts` and tested by
`web/tests/deblox-config.test.mjs`. Resolution order from highest priority to lowest:

1. URL query parameters: `?backend=<url|serverless|custom>` and `?wisp=<url>`
2. Window global override: `window.__DEBLOX_CONFIG__`
3. Browser storage: `localStorage['deblox.config']`
4. Built-in defaults (`DEFAULT_DEBLOX_CONFIG`):
   - `mode: 'serverless'`
   - `wispRelayUrl: 'https://anura.pro/'`
   - `backendUrl: ''`
   - `presets`: `{ robloxInNet: 'https://roblox.in.net', robloxCom: 'https://roblox.com', fracital: 'https://fracit.al' }`

Validation and reactivity:

- Only `http:`, `https:`, `ws:`, and `wss:` URL schemes are accepted. Invalid values
  (such as `javascript:` or `ftp:` or `data:`) fall back to the previous layer or default.
- Trailing slashes are stripped from `backendUrl` and enforced on `wispRelayUrl`.
- `setDebloxConfig(partial)` persists to `localStorage['deblox.config']`, notifies
  `subscribeDebloxConfig` listeners, and dispatches `deblox:config-change` on `window`.
- `resetDebloxConfig()` removes `localStorage['deblox.config']` and emits the same event.

## 5. Auth Modes

`resolveAuthMode()` maps the effective `mode` to one of two auth paths:

- `upstream-wisp` (when `mode === 'serverless'`):
  - Default mode for static hosting (Cloudflare Pages).
  - API paths stay relative; upstream traffic tunnels through `wispRelayUrl`
    (default `https://anura.pro/`) using upstream accounts.
- `fracital-central` (when `mode === 'custom'`):
  - Used with a self-hosted or preset backend (such as `https://roblox.in.net`,
    `https://roblox.com`, or `https://fracit.al`).
  - `resolveApiUrl(path)` rewrites relative paths to `${backendUrl}/${path}`.
  - Absolute URLs with an explicit scheme are returned unchanged.
