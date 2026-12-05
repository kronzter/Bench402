/* bench402 golden image for Board A: a fixed, recognisable control beacon.
 * Non-connectable, no local name, manufacturer data = test company ID 0xFFFF
 * followed by the ASCII marker "HIL402-GOLDEN".
 */
#include <stdio.h>

#include "bench_ble.h"
#include "board_led.h"
#include "host/ble_hs.h"

static const uint8_t MFG[] = {0xFF, 0xFF, 'H', 'I', 'L', '4', '0', '2', '-', 'G', 'O', 'L', 'D', 'E', 'N'};

static void on_ready(uint8_t own_type, const char *addr)
{
    struct ble_hs_adv_fields f = {0};
    f.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
    f.mfg_data = MFG;
    f.mfg_data_len = sizeof MFG;
    int rc = ble_gap_adv_set_fields(&f);
    if (rc != 0) {
        printf("golden: adv_set_fields failed rc=%d\n", rc);
        return;
    }
    struct ble_gap_adv_params p = {0};
    p.conn_mode = BLE_GAP_CONN_MODE_NON;
    p.disc_mode = BLE_GAP_DISC_MODE_GEN;
    p.itvl_min = BLE_GAP_ADV_ITVL_MS(100);
    p.itvl_max = BLE_GAP_ADV_ITVL_MS(100);
    rc = ble_gap_adv_start(own_type, NULL, BLE_HS_FOREVER, &p, NULL, NULL);
    if (rc != 0) {
        printf("golden: adv_start failed rc=%d\n", rc);
        return;
    }
    printf("bench402 golden beacon advertising addr=%s\n", addr);
    board_led_show(BOARD_LED_GOLDEN);
}

void app_main(void)
{
    bench_ble_init();
    bench_ble_run(on_ready);
}
