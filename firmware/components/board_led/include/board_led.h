#pragma once

/* Board A's "what am I running" light on the DevKitC-1 RGB LED. Cosmetic only. */
typedef enum {
    BOARD_LED_OFF,
    BOARD_LED_GOLDEN,      /* green heartbeat: golden control beacon advertising */
    BOARD_LED_ADVERTISING, /* solid yellow: the image under test is advertising */
} board_led_pattern_t;

void board_led_show(board_led_pattern_t pattern);
