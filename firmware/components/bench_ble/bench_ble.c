#include "bench_ble.h"

#include <stdio.h>

#include "esp_log.h"
#include "host/ble_hs.h"
#include "host/util/util.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "nvs_flash.h"

static const char *TAG = "bench_ble";
static bench_ble_ready_cb s_on_ready;

static void on_reset(int reason)
{
    ESP_LOGE(TAG, "host reset, reason=%d", reason);
}

static void on_sync(void)
{
    /* 0 = prefer the public identity address; no privacy, no random address. */
    int rc = ble_hs_util_ensure_addr(0);
    if (rc != 0) {
        ESP_LOGE(TAG, "ensure_addr rc=%d", rc);
        return;
    }
    uint8_t own_type;
    rc = ble_hs_id_infer_auto(0, &own_type);
    if (rc != 0) {
        ESP_LOGE(TAG, "infer_auto rc=%d", rc);
        return;
    }
    uint8_t v[6];
    rc = ble_hs_id_copy_addr(own_type, v, NULL);
    if (rc != 0) {
        ESP_LOGE(TAG, "copy_addr rc=%d", rc);
        return;
    }
    char addr[18];
    /* NimBLE stores addresses little-endian. */
    snprintf(addr, sizeof addr, "%02X:%02X:%02X:%02X:%02X:%02X", v[5], v[4], v[3], v[2], v[1], v[0]);
    s_on_ready(own_type, addr);
}

static void host_task(void *param)
{
    nimble_port_run();
    nimble_port_freertos_deinit();
}

void bench_ble_init(void)
{
    esp_err_t ret = nvs_flash_init();
    if (ret == ESP_ERR_NVS_NO_FREE_PAGES || ret == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        ret = nvs_flash_init();
    }
    ESP_ERROR_CHECK(ret);
    ESP_ERROR_CHECK(nimble_port_init());
}

void bench_ble_run(bench_ble_ready_cb on_ready)
{
    s_on_ready = on_ready;
    ble_hs_cfg.reset_cb = on_reset;
    ble_hs_cfg.sync_cb = on_sync;
    nimble_port_freertos_init(host_task);
}
