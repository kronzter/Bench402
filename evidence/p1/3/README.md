# M3 P1 evidence: joined live drills on the bench

These drills follow [P2's run sheet](../../../docs/handover/2026-12-06-p2-to-p1-m3-run-sheet.md) and [D-P2-010](../../../DECISIONS_P2.md#d-p2-010--m3-automatic-escrow-settlement-and-refund). P1 operates the bench and records the hardware half. P2 records the chain and HTTP half in `evidence/p2/3/`.

**Status: done. Both drills ran on 2026-12-05 (UTC) on the bench and on Tachi Signet (`LIVE_HARDWARE` + `LIVE_TESTNET`). The bench half is below; P2's half is in [evidence/p2/3/](../../p2/3/README.md).**

## Preflight (P1, 2026-12-05T21:3xZ, bench host)

- Revision: `main` with P2's `0ca0168` merged (`a8291d1`).
- Local P1 commits since the run sheet were reported to P2: the runner's `build` and `count` subcommands (D-P1-010/011), and golden's Board A LED (D-P1-012). The approved images are unchanged.

| Check | Observed |
|---|---|
| `sha256sum firmware/approved/buggy.bin fixed.bin` | `517025618dc1…6d58c` and `e90211b4306d…e29a`. Both match the run sheet |
| `bench.py health` | `READY` (A on COM8, B on COM9, golden beacon seen) |
| `cloudflared` | running (`cloudflared tunnel run bench402`) |
| `server/`: `npm run check` | exit 0 |
| `server/`: `npm run bench:verify-host` (fixture mode, temp dir) | `fixtureHostVerified: true`, `replayedOnRestart: true`, hardware Python = the IDF 5.5 env, `bench.py` = `firmware/runner/bench.py` |
| `npm ci` | Skipped. `server/package-lock.json` was unchanged by the merge, and `node_modules` was present. The read-only status server was still running from `server/` |

Server for the drills: P2's `server/` started on the bench host with `npm.cmd start` and the run-sheet environment (worker token entered privately). `/health` at 21:46:41Z locally and through `https://bench402.kronzter.dev` gave `hardwareDispatchAvailable: true`; five more tunnel probes at 21:49:13–16Z returned 200.

## Summary

| Job | Bench result | Job image flashes | `health` afterwards |
|---|---|---|---|
| `p2-m3-live-refund-01` | INFRA_ERROR / RESTORE_FAILED | 1 (`buggy.bin`) | READY 21:56:54Z |
| `p2-m3-live-refund-03` | INFRA_ERROR / CAPTURE_INTERRUPTED | 1 (`buggy.bin`) | READY 22:07:37Z |
| `p2-m3-live-fail-01` | FAIL / ADV_NAME_MISSING | 1 (`buggy.bin`), duplicate request did not reach the bench | READY 22:11:56Z |

Each request had `imageSha256` `517025618dc1…6d58c` (the approved `buggy.bin`). Job files are in [jobs/](jobs/), without `image.bin`. `verify.py` gives OK for all three records (schema valid; the two with a capture re-decode from raw `scanner.log`).

Board B turns blue for every scan window, three per job: the golden check before flashing (3 s), the capture (5 s), and the golden check after the restore (3 s).

## Drill 1: refund

### `p2-m3-live-refund-01` (B pulled too late)

- Phases: CLAIMED, GOLDEN_OK, FLASHED, OBSERVED, DONE INFRA_ERROR (43.4 s).
- The capture window `cap-1796507517` ran 21:51:57.1–21:52:02.1Z to the end and recorded 43 primary packets from `94:A9:90:1C:80:52`, all `020106`. The runner kept the measured FAIL / ADV_NAME_MISSING in `meta.json` only.
- B was unplugged during the check after the restore: `RESTORE_FAILED`, "SerialException during restore: ClearCommError failed (… A device which does not exist was specified …)".
- `esptool.log`: golden, `buggy.bin` once, then golden again. A's UART after the restore ends with `bench402 golden beacon advertising`, so golden was back on A; only the check through B failed. No reflash was needed.
- P2 reported RunRefunded, then closeSession, with the 60,000 budget recovered.

### `p2-m3-live-refund-03` (B pulled during the capture)

- P2 dispatched a fresh job ID for the intended code (no `-02` reached the bench).
- Phases: CLAIMED 22:05:35Z, GOLDEN_OK 22:05:50Z, FLASHED 22:05:59Z, DONE INFRA_ERROR 22:06:13Z (38.1 s).
- B was unplugged during the capture window `cap-1796508359`: **`CAPTURE_INTERRUPTED`**, "SerialException during capture: ClearCommError failed (PermissionError(13, 'Access is denied.' …))". There is no capture in the record.
- `esptool.log`: golden, `buggy.bin` once, golden again. B was reconnected, and `health` at 22:07:37Z gave READY with the golden beacon seen.

## Drill 2: paid FAIL with a duplicate request (`p2-m3-live-fail-01`)

- Phases: CLAIMED 22:09:32Z, GOLDEN_OK 22:09:47Z, FLASHED 22:09:56Z, OBSERVED 22:10:02Z, RESTORED and DONE FAIL 22:10:17Z (45.1 s).
- Record: **FAIL / ADV_NAME_MISSING**, "Primary advertisement contains flags and no local name …"; `flashedSha256` `517025618dc1…6d58c`; 43 primary packets, all `020106`, in window `cap-1796508596`.
- `esptool.log` holds exactly one `buggy.bin` write, plus the golden writes before and after.
- No job file changed after 22:10:17Z (watched to 22:11:47Z), and P2's `server/.bench-jobs/jobs/` holds one intent and one completion for this job. P2's evidence shows how the duplicate was answered.
- `health` at 22:11:56Z: READY, golden beacon seen.

## Join with P2's evidence

Transactions are on Tachi Signet, copied from [P2's M3 evidence](../../p2/3/README.md) (revision `604df44`, proofs at `5530412`).

| Job | Session / run | Reserve | Settle or refund | closeSession |
|---|---|---|---|---|
| `p2-m3-live-refund-01` | 1 / 1 | [`3a9941aec9…`](https://signet.tachibtcscan.com/tx/3a9941aec99c09a260c7782077e06a41cfbb897240ac1af918cf1c569f8a22a8) | RunRefunded [`34ccbe7d4e…`](https://signet.tachibtcscan.com/tx/34ccbe7d4ee1c12d9fec959d695d7de024542d77bb29a222e7c2e766e7fe8750) | [`63ddfd7f40…`](https://signet.tachibtcscan.com/tx/63ddfd7f40fd0afe494a3872bdc7415d35dcb044407f26378f9b5bd4be8ec50b) |
| `p2-m3-live-refund-03` | 2 / 2 | [`d043de0348…`](https://signet.tachibtcscan.com/tx/d043de03486fa6c5b194164f43df1430c3ac6d1e0464bc5e2562c97cb15a72db) | RunRefunded [`c6d629e35a…`](https://signet.tachibtcscan.com/tx/c6d629e35ae6a2c9578bc4ac066bc75d82f74370b8ab80c203759124cec0672c) | [`74cfe2c881…`](https://signet.tachibtcscan.com/tx/74cfe2c881a66fd217d19dded25511934a809cb8910b2fa92d67def04e225b9d) |
| `p2-m3-live-fail-01` | 3 / 3 | [`00f80a9c7a…`](https://signet.tachibtcscan.com/tx/00f80a9c7a269f6d6caf9bbc8159728b37b8413b3cfbb46e45dfe0318d066cd6) | RunSettled(FAIL) [`2e256008af…`](https://signet.tachibtcscan.com/tx/2e256008af1373709af7781430a18ac93e997944edeb88531ac0730cb95786c8) | — (session 3 kept 40,000 for M4) |

After each refund and close the buyer held 60,000 and the lab 0. After `fail-01` the lab held 20,000. P2 reports that both identical paid `POST /runs` for `fail-01` returned the same capture (`startedAt` 22:09:56.533Z); the bench side above shows a single job-image flash.

## Human verification (bench owner, 2026-12-05)

The bench owner confirmed to P1:
1. `p2-m3-live-refund-01`: B was unplugged late, after the capture had finished (hence RESTORE_FAILED).
2. `p2-m3-live-refund-03`: B was unplugged about 1 s into the second blue (the capture window).
3. `p2-m3-live-fail-01`: B turned blue during the run and nobody touched either board.
