/* bench402 demo DUT: a BLE peripheral called "LabSensor".
 *
 * Planted bug (buggy build): the GAP device name is set, the console says
 * "advertising started", but the advertising data carries only Flags, so a
 * scanner sees an unnamed device. The fixed build (DEMO_FIXED=1) adds the
 * complete local name to the primary advertising payload.
 */
#include <stdio.h>
#include <string.h>

#include "bench_ble.h"
#include "host/ble_hs.h"
#include "services/gap/ble_svc_gap.h"

#define DEVICE_NAME "LabSensor"

static uint8_t s_own_type;
static int gap_event(struct ble_gap_event *event, void *arg);

static void advertise(void)
{
    struct ble_hs_adv_fields fields = {0};
    fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
#ifdef DEMO_FIXED
    const char *name = ble_svc_gap_device_name();
    fields.name = (const uint8_t *)name;
    fields.name_len = strlen(name);
    fields.name_is_complete = 1;
#endif
    int rc = ble_gap_adv_set_fields(&fields);
    if (rc != 0) {
        printf("adv_set_fields failed rc=%d\n", rc);
        return;
    }
    struct ble_gap_adv_params params = {0};
    params.conn_mode = BLE_GAP_CONN_MODE_UND;
    params.disc_mode = BLE_GAP_DISC_MODE_GEN;
    params.itvl_min = BLE_GAP_ADV_ITVL_MS(100);
    params.itvl_max = BLE_GAP_ADV_ITVL_MS(100);
    rc = ble_gap_adv_start(s_own_type, NULL, BLE_HS_FOREVER, &params, gap_event, NULL);
    if (rc != 0) {
        printf("adv_start failed rc=%d\n", rc);
        return;
    }
    printf("advertising started\n");
}

static int gap_event(struct ble_gap_event *event, void *arg)
{
    switch (event->type) {
    case BLE_GAP_EVENT_DISCONNECT:
    case BLE_GAP_EVENT_ADV_COMPLETE:
        advertise();
        break;
    case BLE_GAP_EVENT_CONNECT:
        if (event->connect.status != 0) {
            advertise();
        }
        break;
    default:
        break;
    }
    return 0;
}

static void on_ready(uint8_t own_type, const char *addr)
{
    s_own_type = own_type;
    printf("bench402 demo addr=%s name=%s\n", addr, ble_svc_gap_device_name());
    advertise();
}

void app_main(void)
{
    bench_ble_init();
    ble_svc_gap_init();
    ble_svc_gap_device_name_set(DEVICE_NAME);
    bench_ble_run(on_ready);
}
