JOBS ?= 3
BUILD_ROOT := build
RELEASE_DIR := $(BUILD_ROOT)/release
RELEASE_BIN := $(RELEASE_DIR)/deblox-rcc
NATIVE_BIN := $(RELEASE_DIR)/deblox-native

CMAKE ?= cmake
GENERATOR ?= Ninja
CMAKE_FLAGS ?= -DCMAKE_BUILD_TYPE=Release

.PHONY: help build-engine test-engine cross-windows-x64 cross-macos-x64 cross-macos-arm64 cross-wasm32 clean

help:
	@echo "Deblox engine build targets:"
	@echo "  build-engine       Build standalone libdeblox-engine.a, $(RELEASE_BIN), and $(NATIVE_BIN)"
	@echo "  test-engine        Run $(RELEASE_BIN) --self-test and $(NATIVE_BIN) --self-test"
	@echo "  cross-windows-x64  Cross-compile for windows-x64 (requires zig or mingw-w64)"
	@echo "  cross-macos-x64    Cross-compile for macos-x64 (requires zig)"
	@echo "  cross-macos-arm64  Cross-compile for macos-arm64 (requires zig)"
	@echo "  cross-wasm32       Cross-compile for wasm32 (requires Emscripten emcmake)"
	@echo "  clean              Remove build directory"

build-engine:
	$(CMAKE) -S engine -B $(RELEASE_DIR) -G $(GENERATOR) $(CMAKE_FLAGS) -DDEBLOX_TARGET=linux-x64
	$(CMAKE) --build $(RELEASE_DIR) -j$(JOBS)
	@echo "Built: $(RELEASE_BIN)"
	@echo "Built: $(NATIVE_BIN)"

test-engine: build-engine
	./$(RELEASE_BIN) --self-test
	./$(NATIVE_BIN) --self-test

cross-windows-x64:
	@command -v zig >/dev/null 2>&1 || (echo "error: zig not found" && exit 1)
	$(CMAKE) -S engine -B $(BUILD_ROOT)/windows-x64 -G $(GENERATOR) $(CMAKE_FLAGS) \
		-DDEBLOX_TARGET=windows-x64 \
		-DCMAKE_SYSTEM_NAME=Windows \
		-DCMAKE_C_COMPILER="zig;cc;-target;x86_64-windows-gnu" \
		-DCMAKE_CXX_COMPILER="zig;c++;-target;x86_64-windows-gnu"
	$(CMAKE) --build $(BUILD_ROOT)/windows-x64 -j$(JOBS)

cross-macos-x64:
	@command -v zig >/dev/null 2>&1 || (echo "error: zig not found" && exit 1)
	$(CMAKE) -S engine -B $(BUILD_ROOT)/macos-x64 -G $(GENERATOR) $(CMAKE_FLAGS) \
		-DDEBLOX_TARGET=macos-x64 \
		-DCMAKE_SYSTEM_NAME=Darwin \
		-DCMAKE_SYSTEM_PROCESSOR=x86_64 \
		-DCMAKE_C_COMPILER="zig;cc;-target;x86_64-macos-none" \
		-DCMAKE_CXX_COMPILER="zig;c++;-target;x86_64-macos-none"
	$(CMAKE) --build $(BUILD_ROOT)/macos-x64 -j$(JOBS)

cross-macos-arm64:
	@command -v zig >/dev/null 2>&1 || (echo "error: zig not found" && exit 1)
	$(CMAKE) -S engine -B $(BUILD_ROOT)/macos-arm64 -G $(GENERATOR) $(CMAKE_FLAGS) \
		-DDEBLOX_TARGET=macos-arm64 \
		-DCMAKE_SYSTEM_NAME=Darwin \
		-DCMAKE_SYSTEM_PROCESSOR=arm64 \
		-DCMAKE_C_COMPILER="zig;cc;-target;aarch64-macos-none" \
		-DCMAKE_CXX_COMPILER="zig;c++;-target;aarch64-macos-none"
	$(CMAKE) --build $(BUILD_ROOT)/macos-arm64 -j$(JOBS)

cross-wasm32:
	@command -v emcmake >/dev/null 2>&1 || (echo "error: emcmake (Emscripten SDK) not found" && exit 1)
	emcmake $(CMAKE) -S engine -B $(BUILD_ROOT)/wasm32 -G $(GENERATOR) $(CMAKE_FLAGS) \
		-DDEBLOX_TARGET=wasm32
	$(CMAKE) --build $(BUILD_ROOT)/wasm32 -j$(JOBS)

clean:
	rm -rf $(BUILD_ROOT)
