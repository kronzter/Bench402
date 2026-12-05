#pragma once
#include <stdint.h>

/* Shared NimBLE bring-up for every bench402 image (golden, demo, scanner).
 * All images use the chip's public identity address (factory MAC + 2 on
 * ESP32-S3), so the DUT keeps one stable over-the-air identity across images.
 */

/* Called once on host sync with the own-address type and "AA:BB:CC:DD:EE:FF". */
typedef void (*bench_ble_ready_cb)(uint8_t own_addr_type, const char *addr);

/* NVS + nimble_port_init. Call before any ble_svc_* setup. */
void bench_ble_init(void);

/* Register the ready callback and start the host task. */
void bench_ble_run(bench_ble_ready_cb on_ready);
