cmake_minimum_required(VERSION 3.16)
project(ballistic_missiles VERSION 1.0.0 LANGUAGES CXX)

option(BALLISTIC_MISSILES_BUILD_TESTS "Build ballistic_missiles unit tests" OFF)
option(BALLISTIC_MISSILES_BUILD_EXAMPLES "Build ballistic_missiles examples" OFF)

add_library(ballistic_missiles INTERFACE)
add_library(ballistic_missiles::missiles ALIAS ballistic_missiles)

target_compile_features(ballistic_missiles INTERFACE cxx_std_20)
target_include_directories(ballistic_missiles INTERFACE
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:include>
)

if(BALLISTIC_MISSILES_BUILD_EXAMPLES)
    add_executable(ballistic_missiles_quickstart examples/quickstart.cpp)
    target_link_libraries(ballistic_missiles_quickstart PRIVATE ballistic_missiles::missiles)
endif()

if(BALLISTIC_MISSILES_BUILD_TESTS)
    enable_testing()
    add_executable(ballistic_missiles_tests tests/test_missiles.cpp)
    target_link_libraries(ballistic_missiles_tests PRIVATE ballistic_missiles::missiles)
    add_test(NAME ballistic_missiles_tests COMMAND ballistic_missiles_tests)
endif()
