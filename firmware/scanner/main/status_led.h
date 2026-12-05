#pragma once
#include <stdbool.h>

/* "Scanner alive" light on the DevKitC-1 RGB LED. Cosmetic only: it reads the
 * state flags and never affects scanning. Red blink = radio not ready, green
 * heartbeat = idle, solid blue = scan window open. */
void status_led_start(const volatile bool *ready, const volatile bool *scanning);
