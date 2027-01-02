cmake_minimum_required(VERSION 3.16)
project(apogee VERSION 1.0.0 LANGUAGES CXX)

if(CMAKE_SOURCE_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR)
    set(APOGEE_IS_TOP_LEVEL ON)
else()
    set(APOGEE_IS_TOP_LEVEL OFF)
endif()

option(APOGEE_BUILD_TESTS "Build apogee unit tests" ${APOGEE_IS_TOP_LEVEL})
option(APOGEE_BUILD_EXAMPLES "Build apogee examples" ${APOGEE_IS_TOP_LEVEL})
option(APOGEE_BUILD_METAL_TESTS "Build Apple Metal GPU tests on macOS" ${APOGEE_IS_TOP_LEVEL})
option(APOGEE_ENABLE_WARNINGS "Enable strict compiler warnings on tests and examples" ON)
option(APOGEE_INSTALL "Generate install and CMake package export rules" ${APOGEE_IS_TOP_LEVEL})

add_library(apogee INTERFACE)
add_library(apogee::apogee ALIAS apogee)

target_compile_features(apogee INTERFACE cxx_std_20)
target_include_directories(apogee INTERFACE
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:include>
)

function(apogee_apply_warnings target_name extra_strict)
    if(NOT APOGEE_ENABLE_WARNINGS)
        return()
    endif()
    if(MSVC)
        target_compile_options(${target_name} PRIVATE /W4)
    elseif(extra_strict)
        target_compile_options(${target_name} PRIVATE -Wall -Wextra -Wpedantic -Wshadow -Wsign-conversion)
    else()
        target_compile_options(${target_name} PRIVATE -Wall -Wextra -Wpedantic)
    endif()
endfunction()

if(APOGEE_BUILD_EXAMPLES)
    add_executable(apogee_quickstart examples/quickstart.cpp)
    target_link_libraries(apogee_quickstart PRIVATE apogee::apogee)
    apogee_apply_warnings(apogee_quickstart ON)
endif()

if(APOGEE_BUILD_TESTS)
    enable_testing()
    add_executable(apogee_tests tests/test_missiles.cpp)
    target_link_libraries(apogee_tests PRIVATE apogee::apogee)
    apogee_apply_warnings(apogee_tests ON)
    add_test(NAME apogee_tests COMMAND apogee_tests)

    if(APPLE AND APOGEE_BUILD_METAL_TESTS AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/test_metal_shaders.mm")
        enable_language(OBJCXX)
        add_executable(apogee_metal_tests tests/test_metal_shaders.mm)
        target_link_libraries(apogee_metal_tests PRIVATE apogee::apogee "-framework Metal" "-framework Foundation")
        target_compile_options(apogee_metal_tests PRIVATE -fobjc-arc)
        set_target_properties(apogee_metal_tests PROPERTIES
            CXX_STANDARD 20
            CXX_STANDARD_REQUIRED ON
            OBJCXX_STANDARD 20
            OBJCXX_STANDARD_REQUIRED ON
        )
        apogee_apply_warnings(apogee_metal_tests OFF)
        add_test(NAME apogee_metal_tests COMMAND apogee_metal_tests)
    endif()
endif()

if(APOGEE_INSTALL)
    include(GNUInstallDirs)
    include(CMakePackageConfigHelpers)

    install(TARGETS apogee EXPORT apogeeTargets)
    install(DIRECTORY include/
        DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}"
        PATTERN ".DS_Store" EXCLUDE
    )
    install(EXPORT apogeeTargets
        FILE apogeeTargets.cmake
        NAMESPACE apogee::
        DESTINATION "${CMAKE_INSTALL_LIBDIR}/cmake/apogee"
    )

    file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/apogeeConfig.cmake"
        "include(\"\${CMAKE_CURRENT_LIST_DIR}/apogeeTargets.cmake\")\n"
    )
    write_basic_package_version_file(
        "${CMAKE_CURRENT_BINARY_DIR}/apogeeConfigVersion.cmake"
        VERSION "${PROJECT_VERSION}"
        COMPATIBILITY SameMajorVersion
        ARCH_INDEPENDENT
    )
    install(FILES
        "${CMAKE_CURRENT_BINARY_DIR}/apogeeConfig.cmake"
        "${CMAKE_CURRENT_BINARY_DIR}/apogeeConfigVersion.cmake"
        DESTINATION "${CMAKE_INSTALL_LIBDIR}/cmake/apogee"
    )
endif()
