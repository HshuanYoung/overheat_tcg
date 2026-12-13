# Header-only dependencies. Keep upstream build/install rules out of this project.
include(FetchContent)
find_package(Threads REQUIRED)
if(POLICY CMP0135)
    cmake_policy(SET CMP0135 NEW)
endif()

set(OVERHEAT_TRANSPORT_ARCHIVES "" CACHE PATH
    "Offline directory containing websocketpp-0.8.2.tar.gz and asio-1.28.2.tar.gz")
set(_ws_archive "https://codeload.github.com/zaphoyd/websocketpp/tar.gz/refs/tags/0.8.2")
set(_asio_archive "https://codeload.github.com/chriskohlhoff/asio/tar.gz/refs/tags/asio-1-28-2")
set(_local "${CMAKE_CURRENT_LIST_DIR}/../../build/p4-transport/deps")
if(OVERHEAT_TRANSPORT_ARCHIVES)
    set(_local "${OVERHEAT_TRANSPORT_ARCHIVES}")
endif()
if(OVERHEAT_TRANSPORT_ARCHIVES OR EXISTS "${_local}/websocketpp-0.8.2.tar.gz")
    set(_ws_archive "${_local}/websocketpp-0.8.2.tar.gz")
endif()
if(OVERHEAT_TRANSPORT_ARCHIVES OR EXISTS "${_local}/asio-1.28.2.tar.gz")
    set(_asio_archive "${_local}/asio-1.28.2.tar.gz")
endif()
FetchContent_Declare(overheat_websocketpp
    URL "${_ws_archive}" DOWNLOAD_NAME websocketpp-0.8.2.tar.gz
    URL_HASH SHA256=6ce889d85ecdc2d8fa07408d6787e7352510750daa66b5ad44aacb47bea76755
    TLS_VERIFY TRUE SOURCE_SUBDIR headers_only)
FetchContent_Declare(overheat_asio
    URL "${_asio_archive}" DOWNLOAD_NAME asio-1.28.2.tar.gz
    URL_HASH SHA256=5705a0e403017eba276625107160498518838064a6dd7fd8b00b2e30c0ffbdee
    TLS_VERIFY TRUE SOURCE_SUBDIR headers_only)
FetchContent_MakeAvailable(overheat_websocketpp overheat_asio)

add_executable(overheat_online "${CMAKE_CURRENT_LIST_DIR}/transport.cpp")
target_compile_features(overheat_online PRIVATE cxx_std_17)
target_compile_definitions(overheat_online PRIVATE ASIO_STANDALONE _WEBSOCKETPP_CPP11_STL_)
target_include_directories(overheat_online SYSTEM PRIVATE
    "${overheat_websocketpp_SOURCE_DIR}" "${overheat_asio_SOURCE_DIR}/asio/include")
target_link_libraries(overheat_online PRIVATE overheat_rooms Threads::Threads)
if(WIN32)
    target_compile_definitions(overheat_online PRIVATE _WIN32_WINNT=0x0601 WIN32_LEAN_AND_MEAN NOMINMAX)
    target_link_libraries(overheat_online PRIVATE ws2_32 mswsock)
endif()
if(MINGW)
    # WebSocket++ predates MinGW's std::thread support and otherwise wants Boost.
    target_compile_definitions(overheat_online PRIVATE _WEBSOCKETPP_CPP11_THREAD_)
    target_link_options(overheat_online PRIVATE -static)
endif()

# Include both notices with the server binary in distribution archives.
configure_file("${overheat_websocketpp_SOURCE_DIR}/COPYING"
    "${CMAKE_CURRENT_BINARY_DIR}/WebSocketPP-LICENSE.txt" COPYONLY)
configure_file("${overheat_asio_SOURCE_DIR}/asio/LICENSE_1_0.txt"
    "${CMAKE_CURRENT_BINARY_DIR}/Asio-LICENSE.txt" COPYONLY)
