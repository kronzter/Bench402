# ble-sensor-demo

A small ESP32-S3 BLE peripheral. It should advertise as `LabSensor`.

Build with ESP-IDF **v5.5.2** (the digest depends on the IDF and toolchain version):

```sh
cd firmware/example
idf.py build
```

The app image is `build/ble-sensor-demo.bin`. Reproducible builds are on, so the same source gives the same SHA-256 on any machine with the same IDF version.

To have the lab test a change, send it as a diff of `firmware/example/main/ble_adv.c` made from the repository root (`git diff`). Only that file may change.
