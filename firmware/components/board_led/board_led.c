#include "board_led.h"

#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "led_strip.h"
#include "sdkconfig.h"

#define DIM 12 /* same level as Board B's status LED */

static const char *TAG = "board_led";
static led_strip_handle_t s_strip;
static volatile board_led_pattern_t s_pattern = BOARD_LED_OFF;

static void led_task(void *arg)
{
    for (int tick = 0;; tick = (tick + 1) % 40) { /* 50 ms ticks, 2 s cycle */
        uint8_t r = 0, g = 0;
        if (s_pattern == BOARD_LED_GOLDEN) {
            g = tick < 2 ? DIM : 0;
        } else if (s_pattern == BOARD_LED_ADVERTISING) {
            r = DIM, g = DIM;
        }
        if (r | g) {
            led_strip_set_pixel(s_strip, 0, r, g, 0);
            led_strip_refresh(s_strip);
        } else {
            led_strip_clear(s_strip);
        }
        vTaskDelay(pdMS_TO_TICKS(50));
    }
}

void board_led_show(board_led_pattern_t pattern)
{
#if CONFIG_BOARD_LED_GPIO >= 0
    s_pattern = pattern;
    if (s_strip) {
        return;
    }
    /* Same setup as esp-idf examples/get-started/blink (RMT backend), as on Board B. */
    led_strip_config_t strip = {.strip_gpio_num = CONFIG_BOARD_LED_GPIO, .max_leds = 1};
    led_strip_rmt_config_t rmt = {.resolution_hz = 10 * 1000 * 1000, .flags.with_dma = false};
    if (led_strip_new_rmt_device(&strip, &rmt, &s_strip) != ESP_OK) {
        ESP_LOGW(TAG, "LED unavailable on GPIO%d", CONFIG_BOARD_LED_GPIO);
        s_strip = NULL;
        return;
    }
    xTaskCreate(led_task, "led", 3072, NULL, 1, NULL);
#endif
}
