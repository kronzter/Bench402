idf_component_register(SRCS "ble_adv.c" REQUIRES bt bench_ble)

# Build variant. Buggy is the default; `idf.py -B build-fixed -DDEMO_FIXED=1 build`
# compiles the one-line repair that places the name in the advertising data.
if(DEMO_FIXED)
    target_compile_definitions(${COMPONENT_LIB} PRIVATE DEMO_FIXED=1)
endif()
