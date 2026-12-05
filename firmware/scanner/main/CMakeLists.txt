idf_component_register(SRCS "scanner.c" "status_led.c"
                       REQUIRES bt bench_ble esp_driver_uart esp_timer esp_app_format)
