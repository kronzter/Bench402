# 1A board mapping

Environment: hardware, Windows 11 bench host, ESP-IDF v5.5.2 Python env (pyserial 3.5, esptool 4.11.dev2).
Recorded 2026-12-05. Both boards connected by their UART (CP2102) connectors directly to the host; A's native USB left disconnected.

| Role | Bridge serial (stable ID) | Port at first connect | USB location | Chip | Factory MAC | Expected BLE address |
|---|---|---|---|---|---|---|
| A · DUT | `48A03DE15D6DEF1196E7CEA7C169B110` | COM8 | 1-1 | ESP32-S3 (QFN56) v0.2, 8 MB PSRAM | 94:a9:90:1c:80:50 | 94:A9:90:1C:80:52 (confirmed: A's UART and B over the air) |
| B · instrument | `1E368FA51D6DEF11A650CDA7C169B110` | COM9 | 1-3 | ESP32-S3 (QFN56) v0.2, 8 MB PSRAM | 94:a9:90:1c:82:20 | 94:A9:90:1C:82:22 (scanner self_report) |

Command: `python -m serial.tools.list_ports -v` then `python -m esptool --port <COM> read_mac` (read-only).

The expected BLE address is factory MAC + 2 (ESP32-S3 default). It becomes confirmed only when B observes it over the air.

## Reconnect check

- [x] Reverse-order reconnect (B first, then A), 2026-12-05: B `1E368FA5…` → COM9, MAC 94:a9:90:1c:82:20; A `48A03DE1…` → COM8, MAC 94:a9:90:1c:80:50. Same serial → same board; roles unchanged.
