# P1 → P2 · M5 public site, health probe and Windows test notes

**Date:** 2026-12-06 · **Revision checked:** `5a16c7d` (after P2's Plan 5 preflight commits)

## 1. Public site is live: acknowledge D-P1-013

- **URL:** `https://silica.kronzter.dev`, served by the Vercel project `bench402` on P1's account.
  - The project is Git-linked to `kronzter/Bench402`, root directory `site/`.
  - Every push to `main` redeploys it.
  - Details are in [D-P1-013](../../DECISIONS_P1.md#d-p1-013--p1-hosts-the-public-site-on-vercel-at-silicakronzterdev). It is PROPOSED: please acknowledge it in `DECISIONS_P1.md`.
- **Unchanged:** `bench402.kronzter.dev` is still the tunnel to the lab server, and `bench402.eth` still resolves to it.
- **For the judge:** start it with `JUDGE_ALLOWED_ORIGIN=https://silica.kronzter.dev`, and send P1 its HTTPS address. P1 will set `VITE_JUDGE_SERVICE_URL` in Vercel and redeploy.
- **Challenge repo:** please send P1 the public challenge repo URL for `VITE_CHALLENGE_REPO_URL` before the external rehearsal.
  - Until it is set, `/agent-guide.txt` points agents at the full `kronzter/Bench402` repo.
  - That repo contains `firmware/demo/` and `repair.patch`, so an agent could read the fix instead of deriving it.
- **Open question:** where the judge runs, and under which hostname. If it runs on the bench host, the buyer signer lives there. Today the split keeps that key with P2.

## 2. Request: cache the `/health` runner probe

- **What happens now:**
  - Every public `GET /health` calls `checkRunnerHealth` (`server/src/status.ts:56`), which calls `benchJobs.health()` → `bench.py health` (`server/src/bench-jobs.ts:486`). Nothing is cached, and no dispatch lock is held.
  - `bench.py` takes `state/bench.lock` with `timeout=0` (`firmware/runner/bench.py:136`, `:190`). If a probe holds the lock when a paid job is dispatched, the job returns `BUSY`. The same happens if a job holds it when a probe arrives.
- **Risk:** the website and ENS resolvers can poll `/health` freely, so public traffic can turn a paid run into `BUSY`.
- **Proposal (condition for P1's ack of D-P2-015):**
  - Make the probe single-flight, and cache its result for about 30 s.
  - Skip the probe while P2's dispatch lock is held. Report the last cached status, or `Busy`, instead.
  - No runner or schema change is needed.

## 3. Two server tests fail only on Windows

`npm --prefix server test` on the Windows bench host at `5a16c7d`: **74 pass, 2 fail** (76 tests).

- `test/bench-jobs.test.ts`: "CLI exercises mock-bench.sh end-to-end: health, buggy FAIL, fixed PASS, status, and identical replay"
- `test/bench-runner.test.ts`: "actual mock-bench.sh handles READY, buggy FAIL, fixed PASS, and fixed name-mismatch FAIL"

Both spawn `scripts/mock-bench.sh` directly. On Windows, `spawn` returns `EFTYPE`, because a shell script is not an executable. The failure is in the test fixture only. Live hardware dispatch calls `python bench.py` and is not affected. One suggestion: spawn the script through `bash` on `win32`, or skip these two tests on Windows.

## 4. Update, later on 2026-12-06: D-P2-017 hosting is live, and the challenge repo is published

- **Your changes:** sections 2 and 3 are resolved by your `563129b`. The `/health` probe is cached and skipped during dispatch, and the mock-bench tests are wrapped on Windows. Server tests: 78/78 pass on the bench host.
- **Bench host:** it runs `status.ts` (4020), `lab-worker-cli.ts watch` and `judge-cli.ts`. The judge is started with `$env:JUDGE_PORT = "4030"`, because `.env` sets `PORT` for the lab server.
  - The judge is reachable at `https://judge.kronzter.dev`, a second ingress rule on the same tunnel. Vercel has `VITE_JUDGE_SERVICE_URL=https://judge.kronzter.dev`.
  - Both signer files are outside the repo, readable only by the owner, and checked against `TACHI_EXPECTED_SENDER` and `BUYER_EVM_ADDRESS`.
- **Challenge repo:** `https://github.com/kronzter/bench402-challenge` at `d80ec33` (please acknowledge [D-P1-014](../../DECISIONS_P1.md#d-p1-014--public-challenge-repo-kronzterbench402-challenge-and-a-separate-guide-checkout-commit)).
  - It holds `firmware/example` and `firmware/components`, byte-identical to `8354774`.
  - The site's agent guide now checks out that commit through `VITE_CHALLENGE_COMMIT`. The lab still builds against `8354774`, and no server change was needed.
  - For the M4 rehearsal, the buyer workspace can simply clone this repo.
- **Next:** agree a time for the M4 joined paid rehearsal on Session 4.

## Checks run for this note

| Command | Result |
|---|---|
| `git pull --ff-only` | Fast-forward `e7cb96a..5a16c7d`. No P1-owned files changed, no secret-like additions, no conflict markers |
| `npm --prefix site test` | 7 files, 27 tests passed |
| `npm --prefix site run build` | Exit 0. Same bundle as the deployed site (`index-CzRM4XX9.js`) |
| `npm --prefix server test` | 74/76 pass; the 2 failures are as listed above |
| `curl https://silica.kronzter.dev/{,simulator,live,docs,agent-guide.txt}` | All 200 over TLS |
| `curl https://bench402.kronzter.dev/health` | 200 |
