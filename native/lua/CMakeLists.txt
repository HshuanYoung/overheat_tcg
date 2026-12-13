include(FetchContent)
if(POLICY CMP0135)
    cmake_policy(SET CMP0135 NEW)
endif()

# The official tarball is shared by desktop and NDK builds. The same checksum
# applies to the local cache, an explicit offline archive and the HTTPS download.
set(OVERHEAT_LUA_ARCHIVE "" CACHE FILEPATH "Offline copy of lua-5.4.9.tar.gz")
set(_archive "${CMAKE_CURRENT_SOURCE_DIR}/../../build/p1-lua/lua-5.4.9.tar.gz")
if(OVERHEAT_LUA_ARCHIVE)
    set(_archive "${OVERHEAT_LUA_ARCHIVE}")
elseif(NOT EXISTS "${_archive}")
    set(_archive "https://www.lua.org/ftp/lua-5.4.9.tar.gz")
endif()
FetchContent_Declare(overheat_lua_source
    URL "${_archive}"
    URL_HASH SHA256=2335b6c582a52654f94612bf10d2f4672805d05329aa6568b1d8cd9e5c6fb8e6
    TLS_VERIFY TRUE
)
FetchContent_MakeAvailable(overheat_lua_source)
set(_lua "${overheat_lua_source_SOURCE_DIR}/src")

# Only the VM and compiler. No libraries, module loader, interpreter or file API.
set(_core lapi lcode lctype ldebug ldo ldump lfunc lgc llex lmem lobject lopcodes
          lparser lstate lstring ltable ltm lundump lvm lzio)
add_library(overheat_lua_vm STATIC)
foreach(_unit IN LISTS _core)
    target_sources(overheat_lua_vm PRIVATE "${_lua}/${_unit}.c")
endforeach()
target_include_directories(overheat_lua_vm PUBLIC "${_lua}")
# Additional libraries are linked only for the full-session rules. The
# original restricted pack evaluator still opens no standard libraries.
add_library(overheat_full_libraries STATIC)
foreach(_lib lauxlib lbaselib lmathlib lstrlib ltablib lutf8lib)
    target_sources(overheat_full_libraries PRIVATE "${_lua}/${_lib}.c")
endforeach()
target_link_libraries(overheat_full_libraries PUBLIC overheat_lua_vm)
set_target_properties(overheat_lua_vm PROPERTIES
    POSITION_INDEPENDENT_CODE ON C_VISIBILITY_PRESET hidden)
if(UNIX)
    target_link_libraries(overheat_lua_vm PRIVATE m)
endif()

# Keep the upstream license beside the generated rules for distribution.
file(READ "${_lua}/lua.h" _header)
string(FIND "${_header}" "Copyright (C) 1994-" _start REVERSE)
string(SUBSTRING "${_header}" ${_start} -1 _license)
string(REGEX REPLACE "\\*+\\/.*$" "" _license "${_license}")
string(REPLACE "\n* " "\n" _license "${_license}")
string(REPLACE "\n*\n" "\n\n" _license "${_license}")
file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/Lua-LICENSE.txt" "${_license}")

set(_rules "${CMAKE_CURRENT_SOURCE_DIR}/../rules")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
    "${_rules}/203000096.lua" "${_rules}/102050090_adjusted.lua" "${_rules}/105110110.lua"
    "${_rules}/205110041.lua" "${_rules}/resonance.lua" "${_rules}/support.lua")
file(READ "${_rules}/support.lua" SUPPORT_SOURCE)
file(READ "${_rules}/resonance.lua" RESONANCE_SOURCE)
file(READ "${_rules}/203000096.lua" AMBUSH)
file(READ "${_rules}/102050090_adjusted.lua" CELIA)
file(READ "${_rules}/105110110.lua" APPRENTICE)
file(READ "${_rules}/205110041.lua" ESCAPE)
configure_file("${_rules}/pack.lua.in" p1.lua @ONLY NEWLINE_STYLE LF)
file(READ "${CMAKE_CURRENT_BINARY_DIR}/p1.lua" PACK_SOURCE)
configure_file(embedded_rules.hpp.in embedded_rules.hpp @ONLY NEWLINE_STYLE LF)

add_library(overheat_lua STATIC rules.cpp)
target_compile_features(overheat_lua PUBLIC cxx_std_17)
target_include_directories(overheat_lua PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}"
    PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
target_link_libraries(overheat_lua PRIVATE overheat_lua_vm)
set_target_properties(overheat_lua PROPERTIES POSITION_INDEPENDENT_CODE ON)
