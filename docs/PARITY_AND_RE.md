# Subsystem Parity and Reverse-Engineering Checklist

This document compares the reference 2016 source tree (`/home/user/src/deblox-2016`)
against the current Deblox implementation in `engine/` and `web/`, lists multi-year
API gaps, and records the IDA Pro reverse-engineering checklist for binary parity.

## 1. Subsystem Parity Table (`deblox-2016` vs `engine/` and `web/`)

| `deblox-2016` Subsystem | Key Reference Contents | Deblox Replacement | Status and Remaining Gaps |
| :--- | :--- | :--- | :--- |
| `App/` | `v8datamodel/`, `v8world/`, `v8kernel/`, `v8tree/`, `v8xml/`, `solver/`, `humanoid/`, `gui/`, `tool/`, `voxel/`, `voxel2/`, `Lua-5.1.4/`, `reflection/`, `script/`, `security/`, `lz4/` | `engine/src/luau_vm.c`, `luau_bridge.cpp`, `luau_roblox_api.c`, `luau_upstream/`, `engine/apps/rcc_place_xml.c`, `rcc_rooms.c` | Replaced Lua 5.1.4 with upstream Luau. XML and binary `.rbxl`/`.rbxm` loaders exist. Full `v8datamodel` class surface, `voxel2` terrain kernel, and constraint `solver/` are incomplete. |
| `App.BulletPhysics/` | Vendored Bullet Physics (`BulletCollision/`, `BulletDynamics/`, `BulletMultiThreaded/`, `BulletSoftBody/`, `LinearMath/`) | `engine/src/physics.c`, `engine/src/physics.h` | Replaced with a custom deterministic fixed-timestep solver (AABB + sphere narrowphase, spatial hash, sequential impulse). Missing convex hulls, triangle meshes, soft bodies, joints/constraints, and compound shapes. |
| `ClientBase/ReflectionMetadata.xml` | 4224 lines, 692 `<Item class=...>` entries, paired with `ReflectionMetadata.cpp`/`.h` | `assets/deblox-2016/ReflectionMetadata.xml`, `web/tests/studio-reflection-parity.test.mjs`, `web/scripts/studio-parity-gate.py` | Metadata file is copied verbatim. Studio reflection tests validate against the metadata. Post-2016 classes, enums, and property descriptors still need incremental sync. |
| `Network/` | RakNet-based replication (`Client.cpp`, `ClientReplicator.cpp`, `ConcurrentRakPeer.cpp`, `DataBlockEncryptor.cpp`, `Compressor.cpp`, `DirectPhysicsReceiver.cpp`, `ClusterUpdateBuffer.cpp`, `ChatFilter.cpp`) | `engine/apps/rcc_rooms.c`, `rcc_rooms_aoi.c`, `rcc_motion.c`, `engine/common/wisp.c`, `ws.c` | Replaced RakNet UDP transport with `wt-relay` framing over WebSocket/Wisp, AOI cell fan-out, join-batch replication, and `ID_PHYSICS` (`0xa1`) datagram remapping. Missing full RakNet reliability/encryption parity for legacy unmodified 2016 clients and streaming terrain cluster updates (`ClusterUpdateBuffer`). |
| `RCCService/` | Windows SOAP service (`RCCService.cpp`, `RCCServiceSoapServiceImpl.cpp`, `gSOAP/`, `ThumbnailGenerator.cpp`, `Mesa-7.8.1/`, `gameserver.txt`, `OperationalSecurity.cpp`) | `engine/apps/rcc_rooms.c`, `engine/apps/roblox_*.c`, `deblox-rcc` target in CI | Replaced SOAP/gSOAP + Mesa 7.8.1 headless renderer with a C11 app module and HTTP/WebSocket room registry. Missing headless 3D thumbnail rasterizer (`ThumbnailGenerator`) and SOAP compatibility shim if legacy RCC job orchestration is needed. |
| `Rendering/` | `GfxBase/`, `GfxCore/`, `GfxRender/`, `RbxG3D/`, `g3d/`, `ShaderCompiler/`, `AppDraw/`, `LibOVR/`, `OpenVR/`, `VrApi/` | `web/src/roblox-renderer/` (`gfx-core/`, `gfx-render/`, `gui-draw.ts`, `mount.ts`, `rbxlx-loader.ts`), `web/src/lib/studio-webgl-viewport.ts`, `assets/deblox-2016/{fonts,textures,sky,particles}/` | Browser WebGL/2D renderer covers basic viewport and GUI drawing. Missing native Direct3D/Metal/Vulkan backends, full material/PBR shader compiler pipeline, shadow maps, post-processing, and VR backends (`LibOVR`/`OpenVR`/`VrApi`). |
| `RobloxStudio/` | Qt + `QTitanRibbon/` desktop IDE (`CSGOperations.cpp`, `CloudEditAdornable.cpp`, `AuthenticationHelper.cpp`, `AutoSaveDialog.cpp`, `BreakpadHandler.cpp`) | `web/src/pages/studio*.astro`, `web/src/lib/studio-*.ts`, `web/public/studio-wasm/` | Web Studio implements ribbon, explorer/properties panels, script editor, toolbox, terrain UI, and WASM Luau/decompiler tools. Missing native Qt/desktop IDE shell, Team Create / Cloud Edit live collaboration backend, and crash reporting pipeline. |
| `WindowsClient/` | Win32 player executable (`Application.cpp`, `Document.cpp`, `RenderJob.cpp`, `UserInput.cpp`, `View.cpp`, `Teleporter.cpp`, `RbxWebView.cpp`, `functionHooks.cpp`, `ReleasePatcher.cpp`) | `web/src/pages/play-frame.astro`, `engine/src/legacy_client.c`, `engine/common/sys_win32.c` | Web player exists in `web/`. Native `WindowsClient` launcher, Win32 input/view loop, in-client WebView, and Teleport handoff are not ported to `engine/`. |
| `CSG/` | `CSGKernel.cpp`, `CSGKernel.h`, `sgCore/` | None in `engine/` | Not implemented. Solid modeling (`UnionAsync`, `SubtractAsync`, `NegateAsync`, `Separate`) requires a boolean geometry kernel or WASM port. |
| `BuiltInPlugins/` | `PhysicsAnalyzer.rbxmx`, `TransformDragger.rbxmx`, `TerrainTools.rbxmx`, `terrain/` | `web/src/lib/studio-plugin-*.ts`, `web/src/lib/studio-terrain-engine.ts` | Replaced with TypeScript Web Studio plugins (asset importer, asset manager, editors, game settings, tools, terrain engine). No direct `.rbxmx` built-in plugin execution parity check yet. |

## 2. Multi-Year API Gaps (2016 to Modern)

Areas where `deblox-2016` and current Deblox still lag behind modern Roblox APIs:

1. **DataModel and Reflection**: Classes, properties, events, and enums added after
   2016 (attributes, tags via `CollectionService`, `TweenService`, modern
   `PathfindingService`, `RunService` frame signals, `UserInputService` extensions).
2. **Luau Runtime**: Full native codegen, parallel Luau (`Actors` / `task.desynchronize`),
   strict type solver diagnostics in Web Studio, and `buffer` / modern library parity.
3. **Physics and Constraints**: `Attachment`, `AlignPosition`, `AlignOrientation`,
   `HingeConstraint`, `WeldConstraint`, `SpringConstraint`, `CylindricalConstraint`,
   collision groups, convex decomposition, and `MeshPart` collision fidelity.
4. **Rendering and Materials**: Future/ShadowMap lighting, PBR `SurfaceAppearance`,
   `Atmosphere`, `Clouds`, `PostEffect` stack, and native GPU backend.
5. **Networking and Replication**: `StreamingEnabled` radius streaming,
   `UnreliableRemoteEvent`, voice chat signaling (`roblox_voice.c` is present as a
   service stub), and modern DataStore/MemoryStore APIs.
6. **CSG and Terrain**: Boolean solid modeling (`CSGKernel` replacement) and full
   smooth voxel terrain serialization/replication matching `voxel2`.
7. **Audio**: Modern `AudioPlayer` / `AudioEmitter` / `Wire` graph and FMOD replacement
   (2016 tree used proprietary `fmod/`).

## 3. IDA Pro Reverse-Engineering Checklist

Status as of **2026-12-30**: `ida-pro-mcp` `idb_list` returned **0 open IDB sessions**.
No live IDB analysis was run during this documentation pass.

When opening RE passes for desktop, console, or client binary parity, load the
relevant IDB/binary and verify these targets:

### Binaries / IDBs to Load

- **Windows Client / Player**: `RobloxPlayerBeta.exe` (x64, and matching 2016 x86
  reference build if checking legacy packet layouts).
- **Windows Studio**: `RobloxStudioBeta.exe` (for ribbon actions, `CSGKernel`
  entry points, reflection registration, and plugin host hooks).
- **RCC / Server Binary**: `RCCService.exe` (for job lifecycle, join-script
  execution, thumbnail rendering, and replication flags).
- **Native Libraries / Plugins**: any reference physics/serializer DLLs or
  archived macOS Mach-O binaries (`RobloxPlayer`, `RobloxStudio`) for ARM64/x64
  comparison.
- **Console Reference Builds** (only when legally available under NDA):
  Xbox GDK, PS5 Prospero, or Switch NX player executables for input/TRC mapping.

### Verification Items per RE Pass

- [ ] **Packet framing and opcodes**: Confirm `0x81` service refs, `0xba` replication
  batch opcodes (`0x01`, `0x04`), `0xa1` `ID_PHYSICS` header layout, and `0xdd`
  property write encoding match `engine/apps/rcc_rooms.c`.
- [ ] **Schema and class IDs**: Diff runtime class/property IDs against
  `schema.json` and `assets/deblox-2016/ReflectionMetadata.xml`.
- [ ] **Luau VM and bytecode version**: Confirm bytecode header/version and opcode
  encoding compatibility with `engine/src/luau_upstream/` and
  `web/public/studio-wasm/studio_luau.wasm`.
- [ ] **Physics constants and step order**: Verify default gravity (`-196.2`),
  timestep, damping, and restitution/friction conventions against `engine/src/physics.c`.
- [ ] **CSG / voxel formats**: Document `CSG` mesh binary layout and `voxel2` terrain
  chunk encoding before implementing replacements in `engine/`.
- [ ] **Auth and ticket flow**: Verify session/ticket negotiation paths against
  `engine/apps/roblox_accounts.c` and `engine/apps/roblox_asset_auth.c`.
- [ ] **Platform input / graphics hooks**: Record controller mappings, viewport
  resize, and fullscreen transitions for future desktop/mobile/console backends.
