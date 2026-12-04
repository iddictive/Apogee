cmake_minimum_required(VERSION 3.16)
project(apogee VERSION 1.0.0 LANGUAGES CXX)

option(APOGEE_BUILD_TESTS "Build apogee unit tests" OFF)
option(APOGEE_BUILD_EXAMPLES "Build apogee examples" OFF)

add_library(apogee INTERFACE)
add_library(apogee::apogee ALIAS apogee)

target_compile_features(apogee INTERFACE cxx_std_20)
target_include_directories(apogee INTERFACE
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:include>
)

if(APOGEE_BUILD_EXAMPLES)
    add_executable(apogee_quickstart examples/quickstart.cpp)
    target_link_libraries(apogee_quickstart PRIVATE apogee::apogee)
endif()

if(APOGEE_BUILD_TESTS)
    enable_testing()
    add_executable(apogee_tests tests/test_missiles.cpp)
    target_link_libraries(apogee_tests PRIVATE apogee::apogee)
    add_test(NAME apogee_tests COMMAND apogee_tests)
endif()
