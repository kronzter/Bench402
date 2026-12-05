cmake_minimum_required(VERSION 3.16)
set(EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../components")
# Fixed version: otherwise ESP-IDF embeds `git describe` (e.g. "<hash>-dirty"), and two builds of the
# same source would get different digests. See CONFIG_APP_REPRODUCIBLE_BUILD in sdkconfig.defaults.
set(PROJECT_VER "1.0.0")
include($ENV{IDF_PATH}/tools/cmake/project.cmake)
idf_build_set_property(MINIMAL_BUILD ON)
project(ble-sensor-demo)

# Reproducible builds hide __FILE__ paths for ESP-IDF and for this project, but the shared
# firmware/components directory is outside the project, so map it the same way (documented
# pattern: build-wide COMPILE_OPTIONS after project()).
get_filename_component(SHARED_COMPONENTS "${CMAKE_CURRENT_LIST_DIR}/../components" ABSOLUTE)
idf_build_set_property(COMPILE_OPTIONS "-fmacro-prefix-map=${SHARED_COMPONENTS}=/COMPONENTS" APPEND)
