# M3 P1 evidence: joined live drills on the bench

These drills follow [P2's run sheet](../../../docs/handover/2026-12-06-p2-to-p1-m3-run-sheet.md) and [D-P2-010](../../../DECISIONS_P2.md#d-p2-010--m3-automatic-escrow-settlement-and-refund). P1 operates the bench and records the hardware half. P2 records the chain and HTTP half in `evidence/p2/3/`.

**Status: preflight done; drills not yet run.**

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

## Drill 1: refund (`p2-m3-live-refund-01`)

To fill in during the drill:
- P2's cue: run ID and reserve transaction.
- The UTC time B turned blue, and the UTC time B was unplugged.
- The record: expected `INFRA_ERROR / CAPTURE_INTERRUPTED`.
- `health` after reconnecting B.

## Drill 2: paid FAIL with a duplicate request (`p2-m3-live-fail-01`)

To fill in during the drill:
- P2's cue.
- The record: expected `FAIL / ADV_NAME_MISSING`, `flashedSha256` `517025618dc1…`.
- `phases.log`.
- How many times `esptool.log` flashed `buggy.bin`: expected exactly 1, plus the golden restore.
- `health` afterwards.
