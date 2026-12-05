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

## Still to do (M4 plan §7)

- A repair diff through `build`, then PASS on the bench.
- A REJECTED diff.
- The human check of the PASS packet with nRF Connect.
- The agent rehearsal (step 6) needs P2's M3, the buyer tools, and P2 accepting built images (D-P1-010/011).
