#include "status_led.h"

#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "led_strip.h"
#include "sdkconfig.h"

#define DIM 12 /* gentle on the eyes and the supply */

static const char *TAG = "status_led";
static led_strip_handle_t s_strip;
static const volatile bool *s_ready, *s_scanning;

static void show(uint8_t r, uint8_t g, uint8_t b)
{
    if (r | g | b) {
        led_strip_set_pixel(s_strip, 0, r, g, b);
        led_strip_refresh(s_strip);
    } else {
        led_strip_clear(s_strip);
    }
}

static void led_task(void *arg)
{
    uint8_t last[3] = {1, 1, 1}; /* force the first write */
    for (int tick = 0;; tick = (tick + 1) % 40) { /* 50 ms ticks, 2 s cycle */
        uint8_t c[3] = {0, 0, 0};
        if (*s_scanning) {
            c[2] = DIM;
        } else if (*s_ready) {
            c[1] = tick < 2 ? DIM : 0;
        } else {
            c[0] = (tick % 20) < 10 ? DIM : 0;
        }
        if (c[0] != last[0] || c[1] != last[1] || c[2] != last[2]) { /* only touch the LED on a change */
            show(c[0], c[1], c[2]);
            last[0] = c[0], last[1] = c[1], last[2] = c[2];
        }
        vTaskDelay(pdMS_TO_TICKS(50));
    }
}

void status_led_start(const volatile bool *ready, const volatile bool *scanning)
{
#if CONFIG_SCANNER_LED_GPIO >= 0
    s_ready = ready;
    s_scanning = scanning;
    /* Same setup as esp-idf examples/get-started/blink (RMT backend). */
    led_strip_config_t strip = {.strip_gpio_num = CONFIG_SCANNER_LED_GPIO, .max_leds = 1};
    led_strip_rmt_config_t rmt = {.resolution_hz = 10 * 1000 * 1000, .flags.with_dma = false};
    if (led_strip_new_rmt_device(&strip, &rmt, &s_strip) != ESP_OK) {
        ESP_LOGW(TAG, "status LED unavailable on GPIO%d", CONFIG_SCANNER_LED_GPIO);
        return;
    }
    led_strip_clear(s_strip);
    xTaskCreate(led_task, "led", 3072, NULL, 1, NULL);
#endif
}
