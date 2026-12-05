# Scanner status light on Board B (hardware)

**Environment:** hardware, same bench as [1A](../1a/boards.md) and [M2](../2/README.md). ESP-IDF v5.5.2, `espressif/led_strip` 3.x (pinned in `firmware/scanner/dependencies.lock`). Captured 2026-12-05.

**What it does:** the scanner image drives the board's addressable RGB LED from its existing state flags, using the official `led_strip` component in the same way as the IDF `get-started/blink` example. Red blink means the radio is not ready, a short green flash every 2 s means idle, and solid blue means a scan window is open. The light only reads state and never affects scanning. If the LED does not start, B logs a warning and keeps scanning. This replaces the deferred attempt in [D-P1-004](../../../DECISIONS_P1.md#d-p1-004--scanner-status-light-on-board-b).

## Board hardware (read from B over USB)

`python -m esptool --port COM9 flash_id` (read-only):

| Item | Value |
|---|---|
| Board | ESP32-S3-DevKitC-1 (owner), UART via CP2102 bridge |
| Chip | ESP32-S3 (QFN56), revision v0.2, 40 MHz crystal |
| PSRAM | 8 MB embedded, AP_3v3 |
| Flash | 8 MB, quad, 3.3 V by eFuse (module ESP32-S3-WROOM-1-N8R8) |
| RGB LED | GPIO38 per DevKitC-1 v1.1; v1.0 boards use GPIO48. The chip cannot report which. `CONFIG_SCANNER_LED_GPIO` selects it (-1 disables) |

## Runs

| # | Build | Check | Observed |
|---|---|---|---|
| 1 | LED on GPIO48 | Flash B with verify, boot | 3 regions verified; booted, `ready:true`, no panic or LED warning |
| 2 | GPIO48 | 20 back-to-back 2 s scan windows on A's address, `self_report` between each | golden seen 20/20; uptime 11913 → 57503 ms, never reset; `health` READY |
| 3 | GPIO48 | Owner watched B | **No light seen** |
| 4 | LED on GPIO38 (`elf_sha256` 34e7e21e…cdd28) | Flash B with verify, boot | 3 regions verified; booted, `ready:true`, no warning |
| 5 | GPIO38 | 8 s idle, then one 10 s scan window | 182 packets from A |
| 6 | GPIO38 | Same 20-window soak | golden seen 20/20; uptime 62984 → 108549 ms, never reset; `health` READY |

**Human verification:** pending. The owner reported no light on the GPIO48 build. The GPIO38 build has not yet been confirmed by eye. If it stays dark, set `CONFIG_SCANNER_LED_GPIO=-1` or reflash the previous scanner build.

**Effect on earlier evidence:** none. The 1A and M2 records were captured with the earlier scanner image, whose hash they record in `meta.json`. The runner does not pin B's image hash.
