# Approved demo images

The exact app binaries the runner admits (`firmware/runner/approved.json`). P2 registers these digests. Rebuilding the same source gives a different digest (the build embeds its compile time), so always use these files, not a rebuild.

| File | SHA-256 | Built from | Expected result |
|---|---|---|---|
| `buggy.bin` | `517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c` | `firmware/demo`, `idf.py -B build-buggy build` | FAIL / ADV_NAME_MISSING |
| `fixed.bin` | `e90211b4306dffa735141b8e69acf12051404450a5c9b6b2351e7fa82ad0e29a` | `firmware/demo`, `idf.py -B build-fixed -DDEMO_FIXED=1 build` | PASS / ADV_NAME_MATCH |

Both are the images flashed in 1A ([evidence](../../evidence/p1/1a/README.md)), copied from those build directories, source commit `d2e160a`. They are app images only; the runner writes the bootloader and partition table from `firmware/golden/build`.
