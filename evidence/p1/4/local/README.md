# M4 local evidence (P1): the example on the real bench

Milestone 4, steps 2 and 5 (in progress). These runs use **hardware only**: no chain, and no buyer agent.

## 1. Reproducible build

See [repro.md](repro.md). Five builds of `firmware/example` give one SHA-256, `134b2750ac897a9cbd1072f09c2acd79f7a1e5aa8696563a4a81f1b2d98ed38a`.

## 2. Lab build of the unmodified example (`bench.py build`, empty diff)

Setup on the bench host:

```sh
git worktree add --detach firmware/runner/state/build-work 2a7240deda1ea7d94053ba415f0cef4985947d9b
# firmware/runner/bench.json: "example": {"commit": "2a7240d…", "dir": "firmware/example", "idfPath": "C:/Users/harsh/esp/v5.5.2/esp-idf"}
```

| Command | Observed |
|---|---|
| `bench.py build --base 2a7240deda1ea7d94053ba415f0cef4985947d9b --diff <empty file>` | exit 0, `ADMITTED`, `imageSha256` `134b2750…d98ed38a`, 128 s (clean build) |
| The same command again | The same record from storage in 0.3 s; no rebuild |

The record is in [build-empty-diff.json](build-empty-diff.json). The digest equals the reproducibility proof's, even though the worktree checks files out with CRLF line endings.

## 3. The example on the bench: FAIL

- Date: 2026-12-05T20:51Z
- Runner: `5ea3f93`+ (`bc9ac2b` runner), with `2a7240d` as the example base
- Boards: A on COM8, B on COM9, `bench402-01`

| Command | Observed |
|---|---|
| `bench.py health` | `READY` (golden beacon seen) |
| `bench.py run --job p1-m4-example-01 --recipe ble.adv --image <imagePath above> --expected-name LabSensor` | exit 0, 44.9 s, **FAIL / ADV_NAME_MISSING**; `flashedSha256` = the admitted digest |
| `bench.py health` afterwards | `READY`, golden restored on A |
| `verify.py p1-m4-example-01/result.json` | schema valid; re-decoding `scanner.log` reproduces FAIL (41 primary packets, 41 scan responses) |
| `bench.py count --since 2026-12-05T20:00:00Z` | `count: 1` (this job) |

What the job shows:
- The DUT `94:A9:90:1C:80:52` advertises the primary payload `020106` (flags only).
- UART prints `ble-sensor-demo addr=94:A9:90:1C:80:52 name=LabSensor` and then `advertising started`. This is the bug the buyer agent has to find.
- `phases.log`: CLAIMED, GOLDEN_OK, FLASHED, OBSERVED, RESTORED, DONE FAIL. There was one flash of the job image.

Job files are in [p1-m4-example-01/](p1-m4-example-01/). `image.bin` is omitted; its digest is in `request.json`.

## 4. The repair: diff, lab build, PASS

[repair.patch](repair.patch) was hand-written (a prepared repair, not an agent's). It makes four added lines in `firmware/example/main/ble_adv.c`, which put the GAP device name into the advertising fields. It was taken with `git diff` from the repo root.

| Command | Observed |
|---|---|
| `bench.py build --base 2a7240d… --diff repair.patch` | exit 0, `ADMITTED`, `imageSha256` `33dadf3fd71c1043f7430f98aa148bf6296a085086fcb2071eff4a3b1535f386`, **19 s** (incremental build) ([record](build-repair.json)) |
| The same command again | A byte-identical record in 0.2 s; no rebuild |
| `bench.py run --job p1-m4-repair-01 … --image <its imagePath> --expected-name LabSensor` | exit 0, 45.1 s, **PASS / ADV_NAME_MATCH**; `flashedSha256` = `33dadf3f…`; `health` READY before and after |
| `verify.py --pair p1-m4-example-01/result.json p1-m4-repair-01/result.json` | OK. Both re-decode from their raw `scanner.log` (FAIL: 41 primary packets; PASS: 44). Distinct job IDs and digests, same boards, DUT address, name, recipe and window, opposite outcomes |

The PASS primary payload from `94:A9:90:1C:80:52` is `0201060a094c616253656e736f72`: flags, then a complete local name (type `09`) "LabSensor".

## 5. A diff outside the allowed file is rejected for free

[reject-cmake.patch](reject-cmake.patch) is the same repair plus a line added to `firmware/example/CMakeLists.txt`.
- **Result:** `bench.py build` gives exit 0, `REJECTED / DIFF_POLICY`, "only firmware/example/main/ble_adv.c may change (diff touches firmware/example/CMakeLists.txt)", in 0.3 s ([record](build-reject-cmake.json)).
- Nothing was built, and nothing was stored (`state/builds/` still held two entries).

## 6. Bench execution count

`bench.py count --since 2026-12-05T20:00:00Z` gives **2**: `p1-m4-example-01` (FAIL, `134b2750…`) and `p1-m4-repair-01` (PASS, `33dadf3f…`). The rejected diff added nothing. See [count.json](count.json).

## 7. Human verification (bench owner, 2026-12-05T21:02Z)

The repair image was flashed again so the bench owner could watch with a phone. The first attempt, `p1-m4-repair-02` (21:00:09–21:00:54Z, PASS), was not observed. The second was `p1-m4-repair-03`: 21:01:35–21:02:19Z, PASS / ADV_NAME_MATCH, flashed `33dadf3f…`, capture window 21:02:00.0–21:02:05.0Z. Its files are in [p1-m4-repair-03/](p1-m4-repair-03/), and `verify.py` re-decodes it (43 primary packets).

The bench owner observed, and reported to P1:
1. nRF Connect showed **`LabSensor`** advertised by Board A.
2. The advertisement details showed a **complete local name of `LabSensor`**.
3. Board B **turned blue** during the capture.

Board A has no visible indicator: its images (golden, demo, example) do not drive the RGB LED. Only Board B's scanner firmware does.

These two runs make the local `count --since 2026-12-05T20:00:00Z` **4** (example-01, repair-01, -02, -03). The "count stays at two" check belongs to the paid session in step 6, which starts a fresh `--since`.
- The agent rehearsal (step 6) needs P2's M3, the buyer tools, and P2 accepting built images (D-P1-010/011).

## 8. Re-run with the Board A LED (example `8354774`, D-P1-012)

The example now lights Board A's LED, so its digest changed. The [repro proof](repro.md) was repeated: five builds give `efe4178d…`. `bench.json` pins `8354774b399a10b85958f195bffe9b5774083665`.

| Command | Observed |
|---|---|
| `bench.py build --base 8354774… --diff <empty file>` | `ADMITTED`, `efe4178d08c1459e910fd209a5027cbbf82befe15adbaaa81128114d9f05a87a`, 141 s. The base changed, so the kept build and `sdkconfig` were cleared and `led_strip` downloaded ([record](build-led-empty-diff.json)) |
| `bench.py build --base 8354774… --diff repair-led.patch` | `ADMITTED`, `f6667abce43fb38d331f110d92e7872c6a2c369254654c35e7346041ec0535a0`, 20 s. [repair-led.patch](repair-led.patch) is the same four lines as before ([record](build-repair-led.json)) |
| `run --job p1-m4-example-02` (21:20:31–21:21:17Z) | **FAIL / ADV_NAME_MISSING**; primary payload `020106`; flashed `efe4178d…` |
| `run --job p1-m4-repair-04` (21:21:18–21:22:04Z) | **PASS / ADV_NAME_MATCH**; primary payload `0201060a094c616253656e736f72`; flashed `f6667abc…` |
| `verify.py --pair …example-02 …repair-04` | OK. Both re-decode from raw `scanner.log` (44 and 46 primary packets). Distinct job IDs and digests, same boards, opposite outcomes |
| `count --since 2026-12-05T21:20:00Z` | **2** ([count-led.json](count-led.json)) |
| `health` before and after | `READY`. The new golden (LED heartbeat) passes the golden check |

These are the current M4 digests. The earlier sections (`134b2750…`, `33dadf3f…`) are the pre-LED example at `2a7240d`; the human check in §7 was done on that version.

**Human verification (bench owner, 2026-12-05):**
- While idle with the new golden, Board A's LED gives a short green blink every 2 s.
- During `p1-m4-example-02` and `p1-m4-repair-04` (21:20–21:22Z), the LED was dark while A was flashed, solid yellow while the job image advertised, then back to the green blink after the restore.
