/* bench402 instrument image for Board B.
 *
 * Line protocol on UART0 (115200 8N1). Commands are plain text lines; every
 * output line is one JSON object, so the host ignores anything not starting
 * with '{' (boot ROM text, stray logs).
 *
 *   ping                      -> {"ev":"pong"}
 *   self_report               -> {"ev":"self",...}
 *   scan <id> <ms> [addr]     -> {"ev":"window_start",...}
 *                                {"ev":"adv",...}  one per received report
 *                                {"ev":"window_end",...}
 *   stop                      -> ends the current window early
 *
 * Active scan, duplicate filtering off, 100% duty cycle. Primary advertising
 * PDUs and scan responses are reported with their own "kind". Offsets are
 * microseconds since the window started, from esp_timer. Every adv line
 * carries the window id, so nothing from an earlier window can be counted.
 */
#include <ctype.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "bench_ble.h"
#include "driver/uart.h"
#include "esp_app_desc.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "host/ble_hs.h"
#include "status_led.h"

#define UART UART_NUM_0
#define MAX_WINDOW_MS 60000
#define ID_MAX 64

static const char *KIND[] = {"ADV_IND", "ADV_DIRECT_IND", "ADV_SCAN_IND", "ADV_NONCONN_IND", "SCAN_RSP"};

static uint8_t s_own_type;
static char s_addr[18] = "";
static volatile bool s_ready;

static volatile bool s_scanning;
static char s_id[ID_MAX + 1];
static int64_t s_t0;
static bool s_filter;
static uint8_t s_filter_val[6]; /* little-endian, as NimBLE stores it */
static uint32_t s_reports, s_emitted;

static void emit(const char *fmt, ...)
{
    char line[256];
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(line, sizeof line - 1, fmt, ap);
    va_end(ap);
    if (n < 0) {
        return;
    }
    if (n > (int)sizeof line - 2) {
        n = sizeof line - 2;
    }
    line[n++] = '\n';
    uart_write_bytes(UART, line, n);
}

static void end_window(const char *reason)
{
    if (!s_scanning) {
        return;
    }
    s_scanning = false;
    emit("{\"ev\":\"window_end\",\"id\":\"%s\",\"reason\":\"%s\",\"elapsed_us\":%lld,\"reports\":%lu,\"emitted\":%lu}",
         s_id, reason, esp_timer_get_time() - s_t0, (unsigned long)s_reports, (unsigned long)s_emitted);
}

static int gap_event(struct ble_gap_event *event, void *arg)
{
    switch (event->type) {
    case BLE_GAP_EVENT_DISC: {
        if (!s_scanning) {
            return 0;
        }
        int64_t t = esp_timer_get_time() - s_t0;
        const struct ble_gap_disc_desc *d = &event->disc;
        s_reports++;
        if (s_filter && memcmp(d->addr.val, s_filter_val, 6) != 0) {
            return 0;
        }
        char hex[2 * BLE_HS_ADV_MAX_SZ + 1];
        int len = d->length_data > BLE_HS_ADV_MAX_SZ ? BLE_HS_ADV_MAX_SZ : d->length_data;
        for (int i = 0; i < len; i++) {
            sprintf(hex + 2 * i, "%02x", d->data[i]);
        }
        hex[2 * len] = '\0';
        const char *kind = d->event_type < 5 ? KIND[d->event_type] : "UNKNOWN";
        const uint8_t *v = d->addr.val;
        s_emitted++;
        emit("{\"ev\":\"adv\",\"id\":\"%s\",\"t_us\":%lld,\"kind\":\"%s\",\"addr\":\"%02X:%02X:%02X:%02X:%02X:%02X\","
             "\"addr_type\":%u,\"rssi\":%d,\"len\":%u,\"data\":\"%s\"}",
             s_id, t, kind, v[5], v[4], v[3], v[2], v[1], v[0], d->addr.type, d->rssi, d->length_data, hex);
        return 0;
    }
    case BLE_GAP_EVENT_DISC_COMPLETE:
        end_window("timeout");
        return 0;
    default:
        return 0;
    }
}

static bool valid_id(const char *id)
{
    size_t n = strlen(id);
    if (n == 0 || n > ID_MAX || !isalnum((unsigned char)id[0])) {
        return false;
    }
    for (size_t i = 0; i < n; i++) {
        char c = id[i];
        if (!isalnum((unsigned char)c) && c != '.' && c != '_' && c != '-') {
            return false;
        }
    }
    return true;
}

static bool parse_addr(const char *s, uint8_t out_le[6])
{
    unsigned b[6];
    char tail;
    if (strlen(s) != 17 || sscanf(s, "%2x:%2x:%2x:%2x:%2x:%2x%c", &b[0], &b[1], &b[2], &b[3], &b[4], &b[5], &tail) != 6) {
        return false;
    }
    for (int i = 0; i < 6; i++) {
        out_le[5 - i] = (uint8_t)b[i];
    }
    return true;
}

static void cmd_scan(char *args)
{
    char *id = strtok(args, " ");
    char *ms_s = strtok(NULL, " ");
    char *addr = strtok(NULL, " ");
    if (!id || !ms_s || strtok(NULL, " ")) {
        emit("{\"ev\":\"error\",\"msg\":\"usage: scan <id> <ms> [addr]\"}");
        return;
    }
    char *end;
    long ms = strtol(ms_s, &end, 10);
    if (!valid_id(id) || *end || ms < 1 || ms > MAX_WINDOW_MS) {
        emit("{\"ev\":\"error\",\"msg\":\"bad id or ms\"}");
        return;
    }
    uint8_t fv[6];
    if (addr && !parse_addr(addr, fv)) {
        emit("{\"ev\":\"error\",\"msg\":\"bad addr\"}");
        return;
    }
    if (!s_ready) {
        emit("{\"ev\":\"error\",\"msg\":\"radio not ready\"}");
        return;
    }
    if (s_scanning) {
        emit("{\"ev\":\"error\",\"msg\":\"busy\",\"id\":\"%s\"}", s_id);
        return;
    }
    strcpy(s_id, id);
    s_filter = addr != NULL;
    if (s_filter) {
        memcpy(s_filter_val, fv, 6);
    }
    s_reports = s_emitted = 0;

    struct ble_gap_disc_params p = {0};
    p.passive = 0;          /* active: also solicit and report scan responses */
    p.filter_duplicates = 0; /* every report, so freshness and timing are visible */
    p.itvl = 0x50;          /* 50 ms */
    p.window = 0x50;        /* 100% duty cycle */
    s_t0 = esp_timer_get_time();
    s_scanning = true;
    int rc = ble_gap_disc(s_own_type, (int32_t)ms, &p, gap_event, NULL);
    if (rc != 0) {
        s_scanning = false;
        emit("{\"ev\":\"error\",\"msg\":\"ble_gap_disc rc=%d\"}", rc);
        return;
    }
    emit("{\"ev\":\"window_start\",\"id\":\"%s\",\"ms\":%ld,\"t0_us\":%lld,\"filter\":\"%s\"}", s_id, ms, s_t0,
         s_filter ? addr : "");
}

static void self_report(void)
{
    /* esp_app_get_elf_sha256() truncates to CONFIG_APP_RETRIEVE_LEN_ELF_SHA (9);
     * the app description carries all 32 bytes. */
    char sha[65];
    const uint8_t *d = esp_app_get_description()->app_elf_sha256;
    for (int i = 0; i < 32; i++) {
        sprintf(sha + 2 * i, "%02x", d[i]);
    }
    emit("{\"ev\":\"self\",\"fw\":\"bench402-scanner\",\"proto\":1,\"elf_sha256\":\"%s\",\"addr\":\"%s\","
         "\"ready\":%s,\"scanning\":%s,\"uptime_ms\":%lld}",
         sha, s_addr, s_ready ? "true" : "false", s_scanning ? "true" : "false", esp_timer_get_time() / 1000);
}

static void handle(char *line)
{
    if (strcmp(line, "ping") == 0) {
        emit("{\"ev\":\"pong\"}");
    } else if (strcmp(line, "self_report") == 0) {
        self_report();
    } else if (strncmp(line, "scan ", 5) == 0) {
        cmd_scan(line + 5);
    } else if (strcmp(line, "stop") == 0) {
        if (s_scanning) {
            ble_gap_disc_cancel();
            end_window("stopped");
        }
    } else if (line[0]) {
        emit("{\"ev\":\"error\",\"msg\":\"unknown command\"}");
    }
}

static void cmd_task(void *arg)
{
    char line[128];
    size_t n = 0;
    for (;;) {
        uint8_t c;
        if (uart_read_bytes(UART, &c, 1, portMAX_DELAY) != 1) {
            continue;
        }
        if (c == '\r') {
            continue;
        }
        if (c == '\n') {
            line[n] = '\0';
            handle(line);
            n = 0;
        } else if (n < sizeof line - 1) {
            line[n++] = (char)c;
        } else {
            n = 0; /* overlong line: drop it */
            emit("{\"ev\":\"error\",\"msg\":\"line too long\"}");
        }
    }
}

static void on_ready(uint8_t own_type, const char *addr)
{
    s_own_type = own_type;
    strncpy(s_addr, addr, sizeof s_addr - 1);
    s_ready = true;
    self_report();
}

void app_main(void)
{
    ESP_ERROR_CHECK(uart_driver_install(UART, 1024, 8192, 0, NULL, 0));
    status_led_start(&s_ready, &s_scanning);
    bench_ble_init();
    bench_ble_run(on_ready);
    xTaskCreate(cmd_task, "cmd", 4096, NULL, 5, NULL);
}
