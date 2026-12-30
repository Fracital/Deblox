# IDA / Binary Parity Report: RobloxStudioBeta.exe (0.751.0.40501)

This document records concrete reverse-engineering and parity findings from the
staged Windows x64 `RobloxStudioBeta.exe` binary compared against Deblox. It
extends [PARITY_AND_RE.md](./PARITY_AND_RE.md) and
[PLATFORM_MATRIX.md](./PLATFORM_MATRIX.md).

## 1. Analysis Status and Methodology

- **Target binary**: `/home/user/.cache/vibeos-roblox-studio64/stage/RobloxStudioBeta.exe`
  (247,117,776 bytes, 235.67 MiB).
- **Live IDA Pro status (2026-12-30)**: A headless `ida_pro_mcp.idalib_server`
  process (PID `522494`, listening on `127.0.0.1:60993`) is actively running
  auto-analysis on `RobloxStudioBeta.exe`. At inspection time (08:33 elapsed,
  82.8% CPU, 2.7% MEM), its on-disk IDB artifacts had reached:
  - `RobloxStudioBeta.exe.id0`: 585 MiB (growing from 559 MiB)
  - `RobloxStudioBeta.exe.id1`: 937 MiB
  - `RobloxStudioBeta.exe.id2`: 412 KiB (growing from 102 B)
  - `RobloxStudioBeta.exe.nam`: 56 KiB
  - `RobloxStudioBeta.exe.til`: 448 B
- **MCP tool binding note**: The `ida-pro-mcp` tool namespace is not bound in
  this worker session, so `idb_list`, `server_health`, `survey_binary`,
  `imports_query`, `search_text`, `find_regex`, and `list_funcs` could not be
  invoked directly. All findings below were extracted read-only directly from
  the PE32+ headers, data directories, import/export tables, `.rsrc` version
  resource, `.rdata` section (66.33 MiB), and companion staged files
  (`AppSettings.xml`, `ReflectionMetadata.xml`).
- **Follow-up**: Once PID `522494` completes auto-analysis, run function-level
  queries (`survey_binary`, `decompile`, `xrefs_to`) from a session with
  `ida-pro-mcp` bound to verify call graphs, packet encoders, and stripped
  feature-flag registration tables (see Section 7).

## 2. Binary Metadata

| Field | Value |
| :--- | :--- |
| Format | PE32+ (Windows GUI, `Subsystem = 2`), x86-64 (`Machine = 0x8664`) |
| File size | 247,117,776 bytes (235.67 MiB) |
| Image size | `0x0f66c000` (246.42 MiB) |
| Size of code | `0x09db1e00` (157.69 MiB) |
| File / Product version | `0.751.0.40501` (`VS_FIXEDFILEINFO`) |
| Internal / Product name | `Roblox Studio Qt` / `Roblox Studio` |
| Company / Copyright | `Roblox Corporation` / `Copyright 2022 Roblox Corporation` |
| Linker version | `14.29` (MSVC toolset) |
| COFF timestamp | `2674103470` (`2054-09-27T06:31:10Z`, deterministic Buck2 `/Brepro` hash) |
| Image base | `0x0000000140000000` |
| Entry point | RVA `0x08b26fb8` (VA `0x0000000148b26fb8`) |
| Characteristics | `0x0022` (executable, large-address-aware); DLL characteristics `0x8160` |
| Exports (4) | `AmdPowerXpressRequestHighPerformance`, `NvOptimusEnablement`, `rbxAllocate`, `rbxDeallocate` |
| Debug RSDS GUID | `00be14b6-48f0-7e41-6eb6-4cc99b791422` (age `1`) |
| PDB path | `C:\buildAgent\work\gameenginebuck2------43\buck-out\v2\art\root\71e5e7ef8a3d2d0e\Client\RobloxStudio\Integration\StudioApp\___RobloxStudio.exe__\RobloxStudioBeta.pdb` |

### PE Data Directories

| Directory | RVA | Size |
| :--- | :--- | :--- |
| Export | `0x0dfbe0b0` | `0x000000b8` |
| Import | `0x0dfbe168` | `0x00000488` |
| Resource | `0x0f4f5000` | `0x00002ed8` |
| Exception | `0x0efd6000` | `0x004f5090` |
| Security (Authenticode) | `0x0eba8e00` | `0x000029d0` |
| BaseReloc | `0x0f4f8000` | `0x00173bbc` |
| Debug | `0x0ce56270` | `0x00000070` |
| TLS | `0x0ce56480` | `0x00000028` |
| LoadConfig | `0x0ce562e0` | `0x00000138` |
| IAT | `0x09db4000` | `0x0000b2a0` |

### PE Section Layout

| Section | VA | VSize | Raw Offset | Raw Size | Perms |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `.text` | `0x0000000140001000` | `0x09db12f3` | `0x00000400` | `0x09db1400` | `R-X` |
| `.rodata` | `0x0000000149db3000` | `0x000008f0` | `0x09db1800` | `0x00000a00` | `R-X` |
| `.rdata` | `0x0000000149db4000` | `0x04253a38` | `0x09db2200` | `0x04253c00` | `R--` |
| `.data` | `0x000000014e008000` | `0x00fcd1a8` | `0x0e005e00` | `0x00510200` | `RW-` |
| `.pdata` | `0x000000014efd6000` | `0x004f5090` | `0x0e516000` | `0x004f5200` | `R--` |
| `ls` | `0x000000014f4cc000` | `0x00026910` | `0x0ea0b200` | `0x00026a00` | `R--` |
| `CPADinfo` | `0x000000014f4f3000` | `0x00000038` | `0x0ea31c00` | `0x00000200` | `RW-` |
| `_RDATA` | `0x000000014f4f4000` | `0x00000230` | `0x0ea31e00` | `0x00000400` | `R--` |
| `.rsrc` | `0x000000014f4f5000` | `0x00002ed8` | `0x0ea32200` | `0x00003000` | `RW-` |
| `.reloc` | `0x000000014f4f8000` | `0x00173bbc` | `0x0ea35200` | `0x00173c00` | `R--` |

Companion staged configuration (`AppSettings.xml`):
`<ContentFolder>content</ContentFolder>`, `<BaseUrl>http://www.roblox.com</BaseUrl>`.

## 3. Imported DLLs and Subsystems

Total static import table: **57 DLLs, 5,659 thunks**. No delay-import directory
is present.

### Top Imported DLLs by Thunk Count

| DLL | Thunks | Subsystem / Role |
| :--- | ---: | :--- |
| `Qt5Widgets.dll` | 2,092 | Desktop IDE UI widgets, script editor (`QPlainTextEdit`) |
| `Qt5Core.dll` | 1,156 | Qt event loop, strings, regex, signals/slots |
| `Qt5Gui.dll` | 733 | Windows, screens, fonts, painting |
| `KERNEL32.dll` | 274 | Win32 core OS, threads, sync, filesystem |
| `MSVCP140.dll` | 243 | MSVC C++ standard library runtime |
| `libfbxsdk.dll` | 233 | FBX 3D asset import/export |
| `QtitanDocking.dll` | 124 | Studio dockable panel layout |
| `USER32.dll` | 122 | Win32 windowing and message pump |
| `api-ms-win-crt-math-l1-1-0.dll` | 88 | CRT math functions |
| `WS2_32.dll` | 61 | Winsock2 TCP/UDP networking |
| `ADVAPI32.dll` | 53 | Registry, SIDs, privileges |
| `Qt5Network.dll` | 50 | Qt HTTP/socket utilities |
| `api-ms-win-crt-stdio-l1-1-0.dll` | 47 | CRT stdio |
| `api-ms-win-crt-string-l1-1-0.dll` | 36 | CRT strings |
| `api-ms-win-crt-runtime-l1-1-0.dll` | 35 | CRT runtime |
| `mimalloc.dll` | 24 | Allocator (`rbxAllocate`/`rbxDeallocate` exported) |
| `VCRUNTIME140.dll` | 24 | MSVC runtime |
| `WINMM.dll` | 24 | Windows multimedia timers/audio |
| `IPHLPAPI.DLL` | 16 | ICMP ping, interface enumeration |
| `QtitanOffice2016Style.dll` | 16 | Studio Office 2016 ribbon/chrome theme |
| `CRYPT32.dll` | 15 | Certs, DPAPI (`CryptUnprotectData`), base64 |
| `QtitanBase.dll` | 15 | Qtitan base style/controls |
| `Qt5Xml.dll` | 14 | DOM XML parsing |
| `GDI32.dll` / `gdiplus.dll` | 12 / 9 | 2D bitmap/drawing support |
| `ole32.dll` / `OLEAUT32.dll` | 12 / 6 | COM / automation |
| `MFPlat.DLL` / `EVR.dll` | 10 / 1 | Media Foundation + DXGI video surfaces |
| `dbghelp.dll` | 6 | Stack symbolication |
| `MSACM32.dll` | 6 | Audio compression manager |
| `SHELL32.dll` / `SHLWAPI.dll` | 6 / 3 | Shell paths, file dialogs, `ShellExecuteW` |
| `bcrypt.dll` | 3 | CNG CSPRNG (`BCryptGenRandom`) |
| `dd-win-prof.dll` | 3 | Datadog Windows profiler (`StartProfiler`/`StopProfiler`) |
| `WebView2Loader.dll` | 3 | Embedded Edge WebView2 (`CreateCoreWebView2EnvironmentWithOptions`) |
| `MSWSOCK.dll` | 2 | `AcceptEx`, `GetAcceptExSockaddrs` |
| `d3d11.dll` | 1 | `D3D11CreateDevice` |
| `dxgi.dll` | 1 | `CreateDXGIFactory` |
| `WININET.dll` | 1 | `InternetGetConnectedState` |

### Subsystem String Markers in `.rdata` (66.33 MiB)

| Subsystem | Marker(s) | Hit Count | Interpretation |
| :--- | :--- | ---: | :--- |
| Rendering | `d3d11.dll` / `dxgi.dll` / `vulkan-1.dll` | 4 / 2 / 1 | D3D11 static import, Vulkan dynamically probed |
| Rendering (absent) | `d3d12.dll` / `opengl32.dll` / `libGLESv2` | 0 / 0 / 0 | Not referenced in `.rdata` |
| Scripting | `Luau` | 538 | Embedded Luau VM/compiler |
| Physics | `btDiscreteDynamicsWorld` / `BulletCollision` | 0 | Bullet replaced with proprietary solver |
| Networking | `RakNet` / `RakPeer` | 321 / 20 | RakNet-derived replication protocol still present |
| HTTP / TLS | `OpenSSL` / `SSL_CTX_new` / `libcurl` | 90 / 2 / 3 | OpenSSL statically linked; minimal curl markers |
| HTTP (absent) | `WinHTTP` | 0 | WinHTTP not used; `WININET` only checks online state |
| Audio | `fmod` / `FMOD` / `WASAPI`/`IAudioClient` | 176 / 139 / 10 | Proprietary FMOD engine + WASAPI backend |
| Embedded Browser | `WebView2` / `libcef` | 119 / 0 | Migrated to WebView2; CEF removed |
| UI Shell | `Qt5Core`/`Gui`/`Widgets` / `Qtitan` | 3 / 174 | Qt5 + Qtitan docking/ribbon chrome |
| Telemetry / Crash | `Backtrace` / `Crashpad` / `sentry` / `Datadog` | 70 / 24 / 9 / 2 | Crashpad/Backtrace + Sentry + Datadog profiling |
| Memory | `mimalloc` | 3 | Statically bound allocator DLL |
| 3D / Compression | `libfbxsdk` / `Draco`/`draco` / `sqlite3` / `ZSTD_decompress` | 1 / 9 / 23 / 2 | FBX, Draco mesh compression, SQLite, ZSTD |
| XR / VR | `OpenXR` / `Oculus` | 5 / 3 | OpenXR replaces legacy `LibOVR` |

## 4. Upstream API Endpoints and Hostnames

Scan of `.rdata` yielded **33 unique Roblox-owned hostnames** (81 total hits):

| Hits | Hostname | Category |
| ---: | :--- | :--- |
| 14 | `create.roblox.com` | Creator docs, settings, studio links |
| 14 | `www.roblox.com` | Base site, asset URLs, account pages |
| 7 | `devforum.roblox.com` | Bug reports, developer forum links |
| 6 | `apis.roblox.com` | Modern Open Cloud / unified API gateway |
| 4 | `assetdelivery.roblox.com` | Asset delivery API |
| 3 | `assetgame.roblox.com` | Legacy asset/game endpoints |
| 2 | `apis.rbxcdn.com` | Config asset mapping CDN |
| 2 | `developer.roblox.com` | Legacy docs |
| 2 | `en.help.roblox.com` | Terms of use / help links |
| 2 each | `www.sitetest{1,2,3}.robloxlabs.com` | Staging environments |
| 1 each | `clientsettingscdn.roblox.com` | Feature flag / client settings CDN |
| 1 each | `client-telemetry.roblox.com`, `ecsv2.roblox.com` | Telemetry / event collection |
| 1 each | `tracing.roblox.com`, `tracing-grpc.roblox.com` | Distributed tracing (HTTP/gRPC) |
| 1 each | `test.public.ecs.roblox.com`, `qdmux.roblox.com` | Internal/test services |
| 1 each | `play.roblox.com`, `play.sitetest{1,2,3}.robloxlabs.com` | Web play allowlist |
| 1 each | `cn.roblox.com`, `c.roblox.cn` | China region endpoints |
| 1 each | `tr.rbxcdn.com`, `trs.rbxcdn.com`, `fts.rbxcdn.com`, `c0{ak,cfly,hw,ll}.rbxcdn.com` | CDN edge/thumbnail hosts |
| 1 | `apis.simulpong.com` | Legacy/partner API host |

### Notable Endpoint URLs Found in `.rdata`

- `https://apis.rbxcdn.com/config-asset-mapping-api/v1/get-asset-id?resourceId=`
- `https://assetdelivery.roblox.com`
- `https://ecsv2.roblox.com/client/pbe`
- `https://client-telemetry.roblox.com`
- `https://www.roblox.com/asset/?`
- `https://play.roblox.com;https://play.sitetest1.robloxlabs.com;https://play.sitetest2...` (includes `wasm.rbx.com`, `wasm-stage.rbx.com`)

### Key Endpoint Substring Counts in `.rdata`

| Substring | Hits | Notes |
| :--- | ---: | :--- |
| `telemetry` | 392 | Extensive telemetry instrumentation |
| `tracing` | 34 | Tracing hooks (HTTP + gRPC) |
| `auth.` | 13 | Subdomain/path fragments (URLs assembled dynamically) |
| `assetdelivery.` | 9 | Direct delivery references |
| `apis.roblox.com` | 6 | Unified API gateway |
| `clientsettings` | 3 | Client flag fetcher |
| `users.` | 1 | Minimal literal host (most routed via `apis.roblox.com` / base URL templates) |
| `ephemeralcounters` | 1 | Legacy metrics endpoint |
| `ecsv2.` | 1 | Event stream v2 |
| `gamejoin.` | 0 | Not hardcoded in `.rdata` (assembled from base domain/templates) |

## 5. Feature Flags and Platform/Console Targets

### Prefixed Feature Flags in `.rdata`

Only **43 unique prefixed flag strings** (`52` total mentions) remain literally
prefixed in `.rdata`:

- `DFFlag` (2): `DFFlagDeferInitialSpawnServer`, `DFFlagSoundServiceMockOutputDevices`
- `DFInt` (3): `DFIntGameNetLocalSpaceMaxSendIndex`, `DFIntIpv6ConnectAttemptCount`, `DFIntIpv6ConnectTimeoutMs`
- `DFString` (2): `DFStringRbxAvatarAbilitiesStudioBeta2ContentUri`, `DFStringVideoUsageLabelAllowlistCsv`
- `FFlag` (29): includes `FFlagLuauExpressionReferencesMethod`, `FFlagVoiceUseWebRTCSession`, `FFlagCollectionServiceTagAddedRemovedOnInstanceSignals`, `FFlagStudioJoinConfigFetcherSharedFuture`, `FFlagEnableSessionStorage`, `FFlagEditorExportHistory`, `FFlagBankGuard`, `FFlagLCQualityValidation`, `FFlagUGCValidate{CurveAnimationRenderedFrames,InstanceTreesEquivalent,PropertiesSensible,SerializeExcludeCollisionPhysics}`, `FFlagDebugEnableTest{CoordinatorService,ServiceDeterministicCapture,ServiceVideoCapture}`, `FFlagDebugUTPController`, `FFlagAssetImportServicePickAnimatedImageFileWithPrompt`, `FFlagAvatarCreationServiceMockSelfieInput`, `FFlagAvatarSettingsAbilityManagerOneLineInit`, `FFlagVideoCaptureServiceMockInput`, `FFlagPluginErrorReporterRegisterExtraDetails`, `FFlagPerformanceControlHarmonyMemoryPressureCallbackEnabled`, `FFlagLDP1124PluginIdentityHandle`, `FFlagAddNewlineAboveOrBelow`, `FFlagDebugLanguageServiceRcConfigLookupForceEnable`, `FFlagDebugStudioForcePrerollAdSimulation`, `FFlagEnableInterstitialAdDuringJoin2`, `FFlagFeatureMatching{Enabled,SearchEnabled}`
- `FString` (7): `FStringDebugRenderingTestVideoCapturePath`, `FStringDebugUTPLauncherWebSocketUri`, `FStringLogReporterSentryDsn`, `FStringPerformanceControlIncludedTunables`, `FStringSlimTranscoderResourcePath`, `FStringStudioPluginsSentryDsn`, `FStringTextureTranscodeRollout`

Because modern Roblox compiles most flag names without the `FFlag`/`DFFlag` prefix
(or registers them via macro-generated tables in `.text`), zero platform-specific
prefixed `FFlag` strings matched directly; recovering the full flag table
requires IDB-level xref analysis against the flag registration function.

### Platform and Build Target Substring Counts (`.rdata`)

| Token | Count | Notes |
| :--- | ---: | :--- |
| `NX` | 849 | High substring count includes non-Switch acronyms (verify via xrefs) |
| `Switch` | 308 | Includes C++ / UI "switch" strings alongside console references |
| `Android` | 108 | Active mobile target references |
| `RobloxStudio` | 76 | Studio self-references |
| `Xbox` | 66 | Console target references |
| `PS4` | 33 | PlayStation 4 references |
| `Win32` | 30 | Desktop Windows platform references |
| `Nintendo` | 26 | Console target references |
| `Quest` | 17 | Meta Quest / VR references |
| `PS5` | 13 | PlayStation 5 references |
| `PlayStation` | 11 | Console target references |
| `iOS` | 10 | Active mobile target references |
| `Orbis` | 6 | PS4 codename |
| `Linux` | 6 | Linux platform / server references |
| `OpenXR` | 5 | Cross-platform VR API |
| `GDK` / `PSN` | 3 / 3 | Xbox GDK / PlayStation Network |
| `UWP` / `Win64` / `RobloxPlayer` | 2 / 2 / 2 | Legacy UWP / desktop player references |
| `Durango` / `Scarlett` / `Prospero` / `macOS` / `RCCService` | 0 | Absent in Studio `.rdata` |

## 6. Service and Reflection Class References

### `ReflectionMetadata.xml` Scale Gap

| File | Lines | `<Item class=...>` Entries |
| :--- | ---: | ---: |
| Staged Studio 0.751 (`stage/ReflectionMetadata.xml`) | 12,176 | 1,961 |
| Deblox 2016 baseline (`assets/deblox-2016/ReflectionMetadata.xml`) | 4,224 | 692 |
| **Delta** | **+7,952 (+188%)** | **+1,269 (+183%)** |

### Core Service Presence in `.rdata` (38 Checked, 38 Present)

| Service / Class | Exact C-string Hits | Substring Hits |
| :--- | ---: | ---: |
| `DataModel` | 2 | 1,547 |
| `Stats` | 2 | 857 |
| `Selection` | 1 | 487 |
| `Terrain` | 2 | 330 |
| `AssetService` | 1 | 188 |
| `Players` | 1 | 184 |
| `MarketplaceService` | 1 | 145 |
| `Workspace` | 2 | 116 |
| `MessagingService` | 1 | 114 |
| `HttpService` | 2 | 103 |
| `TextChatService` | 1 | 82 |
| `VoiceChatService` | 1 | 77 |
| `MemoryStoreService` | 1 | 64 |
| `SoundService` | 1 | 64 |
| `RunService` | 1 | 52 |
| `TeleportService` | 1 | 47 |
| `ScriptContext` | 1 | 45 |
| `Lighting` | 1 | 42 |
| `LocalizationService` | 1 | 41 |
| `PolicyService` | 1 | 34 |
| `StudioService` | 1 | 29 |
| `InsertService` | 1 | 21 |
| `UserInputService` | 1 | 20 |
| `LogService` | 1 | 20 |
| `StarterPlayer` | 1 | 20 |
| `StarterGui` | 3 | 15 |
| `ChangeHistoryService` | 1 | 15 |
| `ReplicatedStorage` | 1 | 14 |
| `DataStoreService` | 1 | 13 |
| `CollectionService` | 1 | 13 |
| `ServerStorage` | 1 | 11 |
| `TweenService` | 1 | 11 |
| `PhysicsService` | 1 | 7 |
| `ServerScriptService` | 1 | 7 |
| `VRService` | 1 | 7 |
| `ReplicatedFirst` | 1 | 6 |
| `PathfindingService` | 1 | 5 |
| `StarterPack` | 1 | 3 |

## 7. Actionable Parity Gaps and Cross-References

1. **Reflection metadata (+1,269 items)**: Sync post-2016 class/property/enum
   descriptors incrementally from `stage/ReflectionMetadata.xml` into Deblox's
   validation baseline (see [PARITY_AND_RE.md](./PARITY_AND_RE.md#1-subsystem-parity-table-deblox-2016-vs-engine-and-web)
   and `engine/src/studio_parity.c`, currently 4,477 lines).
2. **Modern services absent from 2016 baseline**: Prioritize parity stubs/APIs
   for `TextChatService`, `VoiceChatService` (note `FFlagVoiceUseWebRTCSession`),
   `MemoryStoreService`, `MessagingService`, `PolicyService`,
   `LocalizationService`, and `CollectionService` signals.
3. **Physics engine divergence**: `RobloxStudioBeta.exe` 0.751 has zero Bullet
   markers; Deblox's custom solver (`engine/src/physics.c`) aligns with moving
   away from Bullet but still needs constraints, convex/mesh collision, and
   `PhysicsService` collision groups.
4. **Compression and asset formats**: Studio 0.751 references `ZSTD_decompress`,
   `Draco`, and `libfbxsdk`. Add ZSTD/Draco decoding support to `engine/` and
   Web Studio importers as needed for modern `.rbxm`/mesh assets.
5. **Networking and endpoints**: `RakNet`/`RakPeer` remains present (341 hits)
   alongside dynamic `apis.roblox.com` and `assetdelivery.roblox.com` routing.
   Keep Deblox's dual-backend URL resolver (`web/src/lib/deblox-config.ts`)
   compatible with both serverless and custom API gateways.
6. **Platform matrix alignment**: Console/mobile references (`Xbox`, `GDK`,
   `PlayStation`, `PS4`, `PS5`, `Orbis`, `Nintendo`, `Android`, `iOS`, `OpenXR`,
   `Quest`) confirm the multi-target scope tracked in
   [PLATFORM_MATRIX.md](./PLATFORM_MATRIX.md). `RCCService` is absent from
   Studio `.rdata` as expected since server jobs ship separately.
7. **Next IDA Pro MCP pass** (after PID `522494` completes auto-analysis and
   with `ida-pro-mcp` bound):
   - Run `survey_binary(detail_level="minimal")` on `RobloxStudioBeta.exe`.
   - Locate the FastFlag registrar to dump stripped `FFlag`/`DFFlag` names and
     default values.
   - Verify `RakNet` / replication packet framing and Luau bytecode version
     against `engine/src/luau_upstream/` and `engine/apps/rcc_rooms.c`.
   - Trace `ZSTD_decompress` and `assetdelivery.roblox.com` callers for binary
     place/mesh serialization parity.
