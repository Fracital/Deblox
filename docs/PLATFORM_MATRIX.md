# Platform Build Matrix

Status values:

- `supported`: CI job or primary local target runs against existing code.
- `cross-configured`: CMake/CI configure step exists, but full artifact build or runtime test is not yet green.
- `blocked-sdk`: Requires proprietary SDK headers, libraries, or signing keys not present in this repository or public CI.
- `planned`: Target platform layers do not exist yet.

## Summary Table

| Category | Target | Toolchain | Build Command / Target | Status | Missing Platform Layers | Verification Command |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Desktop | `linux-x64` | `clang` (or `gcc`), `cmake`, `ninja-build`, glibc, pthreads, optional `libcrypt` | `cmake -S engine -B build/release -G Ninja -DCMAKE_BUILD_TYPE=Release && cmake --build build/release -j3` | `supported` (pending `engine/CMakeLists.txt`) | `engine/CMakeLists.txt` is not yet committed; native window/GPU backend for full client (currently headless RCC + web renderer) | `./build/release/deblox-rcc --self-test` |
| Desktop | `windows-x64` | MSVC or Clang-CL / MinGW-w64, `cmake`, `ninja`, Winsock2 | `cmake -S engine -B build/win64 -G Ninja -DCMAKE_BUILD_TYPE=Release` | `cross-configured` | `engine/CMakeLists.txt`; `src/compat/win32/` POSIX socket shim is not copied into `engine/`; `sys_win32.c` exists without hashed password or Twisp support; no Win32/D3D11 window shell | `ctest --test-dir build/win64 --output-on-failure` (once built) |
| Desktop | `macos-x64` | Xcode Clang, `cmake`, `ninja`, kqueue | `cmake -S engine -B build/macos-x64 -G Ninja -DCMAKE_OSX_ARCHITECTURES=x86_64 -DCMAKE_BUILD_TYPE=Release` | `cross-configured` | `engine/CMakeLists.txt`; `loop_kqueue.c` and `sys_darwin.c` are present, but no Cocoa/Metal window layer, `.app` bundle config, or notarization CI job | `./build/macos-x64/deblox-rcc --self-test` |
| Desktop | `macos-arm64` | Xcode Clang, `cmake`, `ninja`, kqueue | `cmake -S engine -B build/macos-arm64 -G Ninja -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_BUILD_TYPE=Release` | `cross-configured` | Same gaps as `macos-x64`; add Apple Silicon CI runner and codesign/universal binary step | `./build/macos-arm64/deblox-rcc --self-test` |
| Web / WASM | `wasm32` (Emscripten + Astro portal) | Emscripten SDK (`3.1.74` in CI), `cmake`, `ninja`, `bun`, `node` `22` | `emcmake cmake -S engine -B build/wasm -G Ninja -DCMAKE_BUILD_TYPE=Release -DDEBLOX_TARGET=wasm32`; `cd web && bunx astro build` | `cross-configured` (Astro portal `supported`) | `wasm-check` in `.github/workflows/ci.yml` has `continue-on-error: true` and only runs configure; full WASM link of `engine/` into `web/public/studio-wasm/` is pending; existing `.wasm` binaries (`studio_luau.wasm`, `studio_decomp.wasm`, `luau_lift.wasm`, `kiemfp_core.wasm`) are prebuilt | `cd web && node --test tests/deblox-config.test.mjs && bunx astro build` |
| Mobile | `android-arm64` | Android NDK (r26+), `cmake`, `ninja`, Gradle | `cmake -S engine -B build/android-arm64 -G Ninja -DCMAKE_TOOLCHAIN_FILE=$ANDROID_NDK/build/cmake/android.toolchain.cmake -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-24` | `planned` | No Android toolchain wrapper, JNI bridge, `NativeActivity`/SurfaceView host, OpenGL ES/Vulkan renderer, touch input adapter, or APK/AAB signing pipeline | None yet (requires NDK build and emulator smoke test) |
| Mobile | `ios-arm64` | Xcode (iOS SDK), `cmake`, `ninja` | `cmake -S engine -B build/ios-arm64 -G Ninja -DCMAKE_SYSTEM_NAME=iOS -DCMAKE_OSX_ARCHITECTURES=arm64` | `planned` | No UIKit/Metal host, touch input bridge, App Store provisioning/codesign setup, or `Info.plist`/bundle target (only legacy `RobloxPlayer-Info.plist` exists in `deblox-2016`) | None yet (requires macOS Xcode runner) |
| Console | `xbox-gdk` | Microsoft GDK (NDA), MSVC, `cmake` | Not defined | `blocked-sdk` | Proprietary Xbox GDK headers/libs, D3D12/DirectXMath backend, Xbox Live auth/session adapter, gamepad-only UI navigation, and TRC compliance layer | Blocked on GDK access |
| Console | `playstation-prospero` | Sony PS5 Prospero SDK (NDA), Clang-Prospero | Not defined | `blocked-sdk` | Proprietary Prospero SDK, AGC graphics backend, PSN identity/multiplayer bridge, DualSense input adapter, and SIE certification layer | Blocked on Prospero SDK access |
| Console | `switch-nx` | Nintendo Switch NX SDK (NDA), Clang-NX | Not defined | `blocked-sdk` | Proprietary NintendoSDK, NVN/Vulkan graphics backend, Nintendo Account/network bridge, Joy-Con/Pro Controller input layer, and Lotcheck compliance | Blocked on NX SDK access |

## Current CI Coverage

`.github/workflows/ci.yml` defines three jobs:

1. `engine` (`ubuntu-latest`): installs `cmake`, `ninja-build`, and `clang`; builds `engine/` into `build/release`; runs `./build/release/deblox-rcc --self-test`.
2. `web` (`ubuntu-latest`): sets up Node.js `22` and Bun `latest`; runs `bun install`, `node --test tests/deblox-config.test.mjs`, and `bunx astro build` inside `web/`.
3. `wasm-check` (`ubuntu-latest`, `continue-on-error: true`): installs Emscripten `3.1.74` and runs `emcmake cmake -S engine -B build/wasm -G Ninja -DCMAKE_BUILD_TYPE=Release -DDEBLOX_TARGET=wasm32`.

`.github/workflows/deploy-pages.yml` builds `web/` with `bunx astro build` and deploys `web/dist` to Cloudflare Pages (`--project-name=deblox --branch=main`).
