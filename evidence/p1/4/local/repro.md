# M4 step 2: reproducible build of `firmware/example`

**Result: PASS.** Five builds of the same source give one SHA-256, `134b2750ac897a9cbd1072f09c2acd79f7a1e5aa8696563a4a81f1b2d98ed38a` (503376 bytes, `ble-sensor-demo.bin`).

- Date: 2026-12-06
- Host: the Windows bench host
- Tools: ESP-IDF v5.5.2, the IDF Python 3.11 environment
- Repo: bench402 at `bc9ac2b` plus the uncommitted `firmware/example/`
- Environment: local build, no boards, no chain
- Command: `python evidence/p1/4/local/repro.py <repo> <scratch dir> <IDF_PATH>`

The script copies `firmware/example` and `firmware/components` into scratch folders and builds each with the runner's own `build.idf_compile`, the same path `bench.py build` uses.

| Build | Seconds | SHA-256 |
|---|---|---|
| A-clean | 136.3 | `134b2750ac897a9cbd1072f09c2acd79f7a1e5aa8696563a4a81f1b2d98ed38a` |
| B-clean | 149.8 | `134b2750ac897a9cbd1072f09c2acd79f7a1e5aa8696563a4a81f1b2d98ed38a` |
| C-dirty-git | 133.1 | `134b2750ac897a9cbd1072f09c2acd79f7a1e5aa8696563a4a81f1b2d98ed38a` |
| A2-after-edit | 17.2 | `134b2750ac897a9cbd1072f09c2acd79f7a1e5aa8696563a4a81f1b2d98ed38a` |
| A3-incremental-revert | 12.8 | `134b2750ac897a9cbd1072f09c2acd79f7a1e5aa8696563a4a81f1b2d98ed38a` |

- **A-clean, B-clean:** clean builds in two different folders.
- **C-dirty-git:** a git repo with an uncommitted change (`git describe` = `13bd5ca-dirty`). The fixed `PROJECT_VER` keeps it out of the image.
- **A2:** an incremental rebuild after adding a comment to `ble_adv.c`. Same digest, as expected, since a comment changes no code.
- **A3:** an incremental rebuild after reverting that comment.
- Together these confirm that the lab's warm workspace (an incremental build) gives the same image as a clean build.

## First attempt: FAIL, and the fix

With only `CONFIG_APP_REPRODUCIBLE_BUILD=y` and a fixed `PROJECT_VER`, the clean builds differed:

| Build | Seconds | SHA-256 |
|---|---|---|
| A-clean | 151.9 | `6c34aa3fadd9da9047ca8e0b09173878dce47eb547c1fd4a0b5680ec4a7620af` |
| B-clean | 143.4 | `32fab5f9b2408735be237194561a04545bd3f6aed9fbb1d8699023233492c715` |
| C-dirty-git | 133.0 | `08f02eef4406332e73be42003b7294c9c6ac990897f438975a53b57776457e22` |

- **Cause:** comparing the images showed the absolute host path of `firmware/components/bench_ble/bench_ble.c` embedded through `__FILE__`.
- ESP-IDF's `tools/cmake/prefix_map.cmake` maps `__FILE__` only for the IDF (`/IDF`) and the project folder. The shared components folder is outside the project folder.
- **Fix:** `firmware/example/CMakeLists.txt` adds `-fmacro-prefix-map=<firmware/components>=/COMPONENTS` through `idf_build_set_property(COMPILE_OPTIONS ... APPEND)` after `project()`. This is the documented pattern in `docs/en/api-guides/build-system.rst`.

## Limits

- The agent's own build matches only with the same IDF version and toolchain. The lab's build is authoritative.
- The boards are not involved here. The FAIL on hardware is a separate step.

## Re-run after adding the Board A LED (2026-12-06): PASS

`firmware/example` now calls `board_led_show(BOARD_LED_ADVERTISING)` (shared `firmware/components/board_led`, with `espressif/led_strip` 3.1.1 from the ESP component registry). Its digest changes, so the proof was repeated with the same script. All five builds give **`efe4178d08c1459e910fd209a5027cbbf82befe15adbaaa81128114d9f05a87a`** (529728 bytes). `git describe` for C was `9025062-dirty`.

| Build | Seconds | SHA-256 |
|---|---|---|
| A-clean | 129.9 | `efe4178d08c1459e910fd209a5027cbbf82befe15adbaaa81128114d9f05a87a` |
| B-clean | 140.1 | `efe4178d08c1459e910fd209a5027cbbf82befe15adbaaa81128114d9f05a87a` |
| C-dirty-git | 140.0 | `efe4178d08c1459e910fd209a5027cbbf82befe15adbaaa81128114d9f05a87a` |
| A2-after-edit | 28.4 | `efe4178d08c1459e910fd209a5027cbbf82befe15adbaaa81128114d9f05a87a` |
| A3-incremental-revert | 13.6 | `efe4178d08c1459e910fd209a5027cbbf82befe15adbaaa81128114d9f05a87a` |

- Both clean builds resolved an identical `dependencies.lock` (`led_strip` 3.1.1). That lock is committed in `firmware/example/` so the component version cannot drift.
- The component lives inside the project folder (`managed_components/`), so the existing path mapping already covers it.
- The digests in the first section (`134b2750…`) describe the example before the LED. The evidence sections in the README say which example commit each job used.
