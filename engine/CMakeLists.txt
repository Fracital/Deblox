cmake_minimum_required(VERSION 3.16)

project(deblox_engine LANGUAGES C CXX)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(DEBLOX_TARGET "linux-x64" CACHE STRING "Target triple preset: linux-x64, windows-x64, macos-x64, macos-arm64, wasm32")
option(DEBLOX_USE_LUAU_UPSTREAM "Link upstream Luau C++ compiler and VM via luau_bridge.cpp (OFF uses pure-C luau_vm.c)" ON)
option(DEBLOX_BUILD_RCC "Build the standalone deblox-rcc executable" ON)
option(DEBLOX_BUILD_NATIVE "Build the standalone deblox-native pure-C11 web renderer executable" ON)

set(DEBLOX_ENGINE_DIR "${CMAKE_CURRENT_SOURCE_DIR}")
set(DEBLOX_LUAU_DIR "${DEBLOX_ENGINE_DIR}/src/luau_upstream")

# Target-specific defaults and defines
if(DEBLOX_TARGET STREQUAL "wasm32" OR EMSCRIPTEN)
    set(DEBLOX_IS_WASM ON)
    set(DEBLOX_TARGET_LABEL "wasm32")
elseif(DEBLOX_TARGET STREQUAL "windows-x64" OR WIN32)
    set(DEBLOX_IS_WASM OFF)
    set(DEBLOX_TARGET_LABEL "windows-x64")
elseif(DEBLOX_TARGET STREQUAL "macos-arm64")
    set(DEBLOX_IS_WASM OFF)
    set(DEBLOX_TARGET_LABEL "macos-arm64")
elseif(DEBLOX_TARGET STREQUAL "macos-x64")
    set(DEBLOX_IS_WASM OFF)
    set(DEBLOX_TARGET_LABEL "macos-x64")
else()
    set(DEBLOX_IS_WASM OFF)
    set(DEBLOX_TARGET_LABEL "linux-x64")
endif()

find_package(Threads REQUIRED)

# Optional upstream Luau static library (Ast, Bytecode, Common, Compiler, VM)
if(DEBLOX_USE_LUAU_UPSTREAM)
    file(GLOB LUAU_COMMON_SRCS "${DEBLOX_LUAU_DIR}/Common/src/*.cpp")
    file(GLOB LUAU_AST_SRCS "${DEBLOX_LUAU_DIR}/Ast/src/*.cpp")
    file(GLOB LUAU_BYTECODE_SRCS "${DEBLOX_LUAU_DIR}/Bytecode/src/*.cpp")
    file(GLOB LUAU_COMPILER_SRCS "${DEBLOX_LUAU_DIR}/Compiler/src/*.cpp")
    file(GLOB LUAU_VM_SRCS "${DEBLOX_LUAU_DIR}/VM/src/*.cpp")

    add_library(deblox-luau-upstream STATIC
        ${LUAU_COMMON_SRCS}
        ${LUAU_AST_SRCS}
        ${LUAU_BYTECODE_SRCS}
        ${LUAU_COMPILER_SRCS}
        ${LUAU_VM_SRCS}
    )

    target_include_directories(deblox-luau-upstream PUBLIC
        "${DEBLOX_LUAU_DIR}/Common/include"
        "${DEBLOX_LUAU_DIR}/Ast/include"
        "${DEBLOX_LUAU_DIR}/Bytecode/include"
        "${DEBLOX_LUAU_DIR}/Compiler/include"
        "${DEBLOX_LUAU_DIR}/VM/include"
    )

    # Third-party upstream Luau: suppress upstream warnings while keeping exceptions/optimization flags clean.
    if(MSVC)
        target_compile_options(deblox-luau-upstream PRIVATE /W0)
    else()
        target_compile_options(deblox-luau-upstream PRIVATE -w)
    endif()
endif()

# Core standalone engine sources (no transitive holyWisp HTTP/WS server dependencies)
set(DEBLOX_ENGINE_SOURCES
    "${DEBLOX_ENGINE_DIR}/common/buf.c"
    "${DEBLOX_ENGINE_DIR}/src/physics.c"
    "${DEBLOX_ENGINE_DIR}/src/luau_roblox_api.c"
    "${DEBLOX_ENGINE_DIR}/src/studio_parity.c"
    "${DEBLOX_ENGINE_DIR}/apps/rcc_place_xml.c"
    "${DEBLOX_ENGINE_DIR}/apps/rcc_rooms_aoi.c"
    "${DEBLOX_ENGINE_DIR}/apps/rcc_motion.c"
)

if(DEBLOX_USE_LUAU_UPSTREAM)
    list(APPEND DEBLOX_ENGINE_SOURCES "${DEBLOX_ENGINE_DIR}/src/luau_bridge.cpp")
else()
    list(APPEND DEBLOX_ENGINE_SOURCES "${DEBLOX_ENGINE_DIR}/src/luau_vm.c")
endif()

add_library(deblox-engine STATIC ${DEBLOX_ENGINE_SOURCES})

target_include_directories(deblox-engine PUBLIC
    "${DEBLOX_ENGINE_DIR}/include"
    "${DEBLOX_ENGINE_DIR}/src"
    "${DEBLOX_ENGINE_DIR}/apps"
)

target_compile_definitions(deblox-engine PUBLIC
    DEBLOX_TARGET_NAME="${DEBLOX_TARGET_LABEL}"
    _POSIX_C_SOURCE=200809L
)

if(DEBLOX_USE_LUAU_UPSTREAM)
    target_compile_definitions(deblox-engine PUBLIC DEBLOX_LUAU_UPSTREAM=1)
    target_link_libraries(deblox-engine PUBLIC deblox-luau-upstream)
else()
    target_compile_definitions(deblox-engine PUBLIC DEBLOX_LUAU_UPSTREAM=0)
endif()

if(MSVC)
    target_compile_options(deblox-engine PRIVATE /W3)
else()
    target_compile_options(deblox-engine PRIVATE
        -Wall
        -Wextra
        $<$<COMPILE_LANGUAGE:C>:-Wstrict-prototypes>
        -Wno-unused-parameter
    )
    # Keep -Werror enabled on clean standalone C units.
    set_source_files_properties(
        "${DEBLOX_ENGINE_DIR}/common/buf.c"
        "${DEBLOX_ENGINE_DIR}/src/physics.c"
        "${DEBLOX_ENGINE_DIR}/apps/rcc_rooms_aoi.c"
        "${DEBLOX_ENGINE_DIR}/apps/rcc_motion.c"
        "${DEBLOX_ENGINE_DIR}/apps/rcc_place_xml.c"
        PROPERTIES COMPILE_OPTIONS "-Werror"
    )
endif()

target_link_libraries(deblox-engine PUBLIC Threads::Threads)
if(NOT MSVC AND NOT WIN32)
    target_link_libraries(deblox-engine PUBLIC m)
endif()

if(DEBLOX_BUILD_RCC)
    add_executable(deblox-rcc "${DEBLOX_ENGINE_DIR}/src/deblox_rcc_main.c")
    target_link_libraries(deblox-rcc PRIVATE deblox-engine)
    if(MSVC)
        target_compile_options(deblox-rcc PRIVATE /W4 /WX)
    else()
        target_compile_options(deblox-rcc PRIVATE -Wall -Wextra -Werror -Wno-unused-parameter)
    endif()
    if(WIN32)
        target_link_libraries(deblox-rcc PRIVATE ws2_32)
    endif()
    if(DEBLOX_IS_WASM)
        set_target_properties(deblox-rcc PROPERTIES SUFFIX ".js")
    endif()
endif()

if(DEBLOX_BUILD_NATIVE)
    add_executable(deblox-native
        "${DEBLOX_ENGINE_DIR}/src/web_renderer/deblox_html.c"
        "${DEBLOX_ENGINE_DIR}/src/web_renderer/deblox_thumb3d.c"
        "${DEBLOX_ENGINE_DIR}/src/web_renderer/deblox_native_main.c"
    )
    target_include_directories(deblox-native PRIVATE
        "${DEBLOX_ENGINE_DIR}/src/web_renderer"
    )
    target_compile_definitions(deblox-native PRIVATE
        DEBLOX_TARGET_NAME="${DEBLOX_TARGET_LABEL}"
    )
    if(MSVC)
        target_compile_options(deblox-native PRIVATE /W4 /WX)
    else()
        target_compile_options(deblox-native PRIVATE -Wall -Wextra -Werror -Wstrict-prototypes -Wno-unused-parameter)
    endif()
    if(NOT MSVC AND NOT WIN32)
        target_link_libraries(deblox-native PRIVATE m)
    endif()
    if(DEBLOX_IS_WASM)
        set_target_properties(deblox-native PROPERTIES SUFFIX ".js")
    endif()
endif()
