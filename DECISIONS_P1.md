# bench402 · P1 decisions and plan deviations

P1 records here every choice that departs from, or settles an open point in, MVP_ACTION_PLAN.md, HIL402_TWO_PERSON_PLAN.md, BUILD_V1.md or a tracker. Add the entry before or in the same commit as the change. P2 keeps the matching log in [DECISIONS_P2.md](DECISIONS_P2.md). If an entry changes what P2 builds or consumes, mark it `PROPOSED` until P2 acknowledges, then `AGREED`. An entry that touches the locked Gate 0 interface needs agreement before adoption (see [TRACKER.md](TRACKER.md)).

Template:

```md
## D-P1-NNN · Short title
- Date / status: YYYY-MM-DD · PROPOSED | AGREED | LOCAL (P1-only, no P2 impact) | SUPERSEDED by D-…
- Plan says: <quote or paraphrase, with file and milestone>
- We do instead: <the decision>
- Why: <reason>
- Impact on P2 / interface: <none, or what changes>
```

## D-P1-001 · Bench runner in Python, not Go

- Date / status: 2026-12-05 · AGREED (P2 acknowledged during 1B; stable subprocess CLI unchanged)
- Plan says: MVP_ACTION_PLAN.md milestone 2, "In Go, implement free fixture precheck, a single bench lock, control-beacon check, verified flash, bounded capture, deterministic finding, and golden restore."
- We do instead: P1's private bench runner, payload decoder and 1A capture tooling are written in Python 3.11 under `firmware/runner/`, run from the ESP-IDF v5.5.2 Python environment. Python standard library plus `pyserial` and `esptool`, which that environment already ships.
- Why: The P1/P2 boundary is a command that prints one bench v1 JSON object to stdout, so the runner language is invisible to P2. Flashing, verification and serial access are esptool/pyserial, which are Python; Go would shell out to esptool anyway and adds a toolchain not installed on the bench host. The Gate 0 mock already depends on `python3`.
- Impact on P2 / interface: None to the bench v1 CLI or schema. P2's lab daemon may still be Go or TypeScript; it invokes the runner as a subprocess exactly as it invokes `scripts/mock-bench.sh`. The bench host needs the ESP-IDF Python environment.

## D-P1-002 · esptool 4.11 syntax instead of v5

- Date / status: 2026-12-05 · LOCAL
- Plan says: BUILD_V1.md §2.6, drive flashing through esptool v5 (`write-flash`, `image-info`, `read-mac`), relying on v5's automatic verify.
- We do instead: Use the esptool shipped with ESP-IDF v5.5.2 (4.11.dev2) and its underscore syntax (`write_flash`, `image_info`, `read_mac`). esptool 4.x also verifies the written data by hash after each write; the runner treats a failed verify as `INFRA_ERROR / FLASH_FAILED`.
- Why: Keep the flasher matched to the installed ESP-IDF toolchain rather than installing a second esptool.
- Impact on P2 / interface: None.

## D-P1-003 · Scanner commands are plain text; responses are JSON lines

- Date / status: 2026-12-05 · LOCAL
- Plan says: BUILD_V1.md §2.2, a line-delimited JSON protocol over serial with `ping`, `scan`, `gatt_read`, `self_report`.
- We do instead: The host sends plain-text commands (`ping`, `self_report`, `scan <id> <ms> [addr]`, `stop`); every scanner output line is one JSON object. `gatt_read` is deferred with GATT (MVP cut list).
- Why: Avoids a JSON parser on the instrument; inputs are a few validated tokens. Output stays machine-readable, and the host ignores any line not starting with `{`.
- Impact on P2 / interface: None. This is internal to the P1 bench; P2 consumes only bench v1 JSON from the runner.

## D-P1-004 · Scanner status light on Board B

- Date / status: 2026-12-05 · LOCAL
- Plan says: Not in the plan; requested during 1A as a "scanner alive" indicator (red blink not ready, green heartbeat idle, solid blue during a scan window).
- We do instead: Left out of 1A. The first attempt was a hand-written RMT encoder adapted from `examples/peripherals/rmt/led_strip_simple_encoder`. It hit `rmt_tx_wait_all_done: flush timeout`, then panicked in `rmt_tx_do_transaction` (InstrFetchProhibited) and crash-looped B; B was restored. After M2 the light was rebuilt on the official `espressif/led_strip` component (as in the IDF blink example), with the pin in `CONFIG_SCANNER_LED_GPIO`. The default is GPIO38 (DevKitC-1 v1.1) because the owner saw no light on GPIO48 (v1.0). Soak-tested on B: 20/20 windows, no resets, health READY ([evidence](evidence/p1/led/README.md)). The owner confirmed by eye on GPIO38: blue during scans, green blinks while idle.
- Why: B is the trusted instrument. A cosmetic feature must not put measurements at risk, so it uses the maintained driver and only reads state.
- Impact on P2 / interface: None. B's image hash changes; the runner records it but does not pin it.

## D-P1-005 · No AI-usage disclosure in project docs

- Date / status: 2026-12-05 · PROPOSED (README is shared; awaiting P2 acknowledgement)
- Plan says: AGENTS.md rule 7, "Record AI assistance and human verification"; README.md, "Maintain a brief AI usage log" and an "AI usage summary" in published evidence.
- We do instead: Do not record AI assistance in evidence, trackers, READMEs or commits. Keep recording human verification of hardware and on-chain claims.
- Why: The team's reading is that ETHGlobal encourages AI use and expects it, so a disclosure log adds no value.
- Impact on P2 / interface: P2 drops the AI usage log from its evidence too. No code or interface change.

## D-P1-006 · Runner exits 0 for every printed record, including INFRA_ERROR and BUSY

- Date / status: 2026-12-05 · AGREED (P2 acknowledged 2026-12-05 after consumer proof in milestone 2)
- Plan says: TRACKER.md Gate 0, "A valid FAIL exits zero. Invalid arguments exit 2." Exit codes for INFRA_ERROR and BUSY are not specified; the 1A capture tool used 3 for INFRA_ERROR.
- We do instead: `firmware/runner/bench.py` exits 0 whenever it prints a bench v1 record (PASS, FAIL, INFRA_ERROR, BUSY, and every health status). 2 means bad arguments or an image that failed admission (D-P1-007), with nothing on stdout. 1 means a runner bug, with nothing on stdout.
- Why: The consumer's rule becomes "exit 0 means parse stdout and read `outcome`". Money decisions follow `outcome`, never the exit code.
- Impact on P2 / interface: The daemon must not treat INFRA_ERROR or BUSY as a crashed subprocess. It reads `outcome`; non-zero exit means no record was produced.

## D-P1-007 · Admission rejection is exit 2 with no record

- Date / status: 2026-12-05 · AGREED (P2 acknowledged 2026-12-05 after consumer admission and replay proof in milestone 2)
- Plan says: BUILD_V1.md §4.6/A2, a structured `REJECTED` result for a bad image before payment; MVP plan milestone 2, "free fixture precheck". Bench v1 has no `REJECTED` run record.
- We do instead: Before taking the lock, `bench.py run` checks the image: it exists, `esptool image_info` reports an ESP32-S3 app with valid checksum and hash, it fits the 1 MB factory partition, and its SHA-256 is in `firmware/runner/approved.json` (the controlled demo builds, AGENTS.md rule 6). A failure exits 2 with the reason on stderr and nothing on stdout; no job ID is claimed and the bench is not touched.
- Why: Keeps the locked v1 schema unchanged. Rejection happens before any money should move, so P2 can map exit 2 to its own pre-quote rejection.
- Impact on P2 / interface: P2 should run the same admission before quoting (for example by checking the digest against the approved list) and never reserve for an image the runner would reject. A `REJECTED` record would need a schema change, agreed first.

## D-P1-008 · `filelock` added to the bench host Python environment

- Date / status: 2026-12-05 · LOCAL
- Plan says: D-P1-001 listed only the standard library, `pyserial` and `esptool`.
- We do instead: The single-bench lock uses the maintained `filelock` package (`pip install filelock` into the ESP-IDF Python environment; see `firmware/runner/requirements.txt`).
- Why: The OS releases the lock if the runner process dies, so a crash cannot leave the bench locked; a hand-written lock would have to solve stale locks itself.
- Impact on P2 / interface: None beyond the bench host setup.

## D-P1-009 · Empty advertising payload cannot be recorded in bench v1

- Date / status: 2026-12-05 · AGREED (adopted by P2 in D-P2-014, scoped to FAIL / ADV_PAYLOAD_MALFORMED; P1 signed off the schema 2026-12-06)
- Plan says: bench v1 `primaryPackets[].payloadHex` must match `^(?:[a-fA-F0-9]{2})+$` (at least one byte).
- We do instead: Nothing yet. The decoder classifies a zero-length primary payload as FAIL / ADV_PAYLOAD_MALFORMED, but the resulting record carries `payloadHex: ""` and fails the schema. The approved demo images cannot produce it, so the MVP bench cannot hit this case. Proposal: relax the pattern to `^(?:[a-fA-F0-9]{2})*$` in a v1.1 schema when buyer-built images are admitted (milestone 4).
- Why: Found in code review of milestone 2. A buyer firmware that advertises nothing but an empty PDU is a genuine buyer fault and should be paid as FAIL, not refunded.
- Impact on P2 / interface: If agreed, P2's parser must accept an empty `payloadHex`. Until then, unchanged.

## D-P1-010 · `bench.py build`: the lab builds the buyer's repair from a diff

- Date / status: 2026-12-06 · AGREED (P2 acknowledged 2026-12-06: `build`/`count` server & schema adoption deferred to M4 after M3 drills freeze `bench-v1.schema.json`)
- Plan says: MVP plan, repair admission: "authorize a controlled build from the demo repo with a constrained repair to the advertising code. Register the actual build digest before quoting. Preserve the diff". HIL402_TWO_PERSON_PLAN.md: P1 supplies "the build command" and "a reproducible example repo".
- We do instead: `bench.py build --base <commit> --diff <file.patch>` prints one JSON line and exits 0:
  - **The example lives in bench402** at `firmware/example/` (the user decided this on 2026-12-06, instead of the separate repo proposed in the M4 plan). `--base` is a bench402 commit, and the diff may change only `firmware/example/main/ble_adv.c`. The lab builds in `state/build-work/`, a detached git worktree of bench402 (`git worktree add --detach firmware/runner/state/build-work <commit>`), so its forced checkout and clean never touch the working checkout. `bench.json` `example: {commit, dir, idfPath}` pins it: `commit` is a full 40-character bench402 commit id, `dir` defaults to the repo root, and `idfPath` falls back to `IDF_PATH`. A changed `commit` clears the kept `sdkconfig` and `build/`. Until it is set, `build` answers `UNAVAILABLE / LAB_NOT_CONFIGURED`.
    - **Consequence:** the agent can read `firmware/demo/main/ble_adv.c`, including the `DEMO_FIXED` repair. If the agent copies it, label the run a prepared repair (MVP plan, "Model or repair is slow").
  - Fields: `version`, `command: "build"`, `base`, `diffSha256` and `status`.
  - **`ADMITTED`** adds `imageSha256` and `imagePath`. **`REJECTED`** and **`UNAVAILABLE`** add `reason: {code, detail}`.
  - `REJECTED` means the diff's fault: `BASE_NOT_PINNED`, `DIFF_POLICY`, `DIFF_DOES_NOT_APPLY`, `COMPILE_ERROR` (with an excerpt, local paths redacted) or `IMAGE_INVALID`. Build-stage rejections are stored, so a retry gets the same answer without a rebuild.
  - `UNAVAILABLE` means the lab's fault or a transient one: `LAB_NOT_CONFIGURED`, `BUILD_BUSY`, `BUILD_TIMEOUT` (180 s; the compiler process tree is killed), `BUILD_ENV` or `LAB_INTERNAL` (any unexpected error). The record is not stored; retry later.
  - Exit 2 for bad arguments, the same as `run`.
  - The diff may change only the example's `main/ble_adv.c` (`firmware/example/main/ble_adv.c`), by at most 40 changed lines. Paths are relative to the bench402 root, as `git diff` prints them from a bench402 clone; a diff made inside a standalone copy of the example (`a/main/ble_adv.c`) is rejected as `DIFF_POLICY`.
  - Added lines are split into C tokens and checked against an allow-list, not a ban list.
    - No `#` or `%:` (so no preprocessor), no trigraphs, no block comments, and no backslash outside a string literal.
    - Each identifier must appear in the base file, be a safe C word (`const`, `uint8_t`, `strlen`, `sizeof`, …), follow `.` or `->`, or be a new short local name with no underscore or capitals.
    - `asm`, `volatile`, `goto`, `extern` and similar keywords are refused, along with attribute names (`gnu`, `weakref`, `alias`, `section`, …).
    - No `[[`, `::` or digraphs (`<:`, `:>`, `<%`, `%>`). A C23 attribute such as `[[gnu::weakref("esp_flash_erase_chip")]]` names any symbol from inside a string. The second review compiled this with the installed GCC.
    - Integer literals only, each at most 0xFFFF. A character constant may hold only one character, since `'\x60\x00\x80\x00'` is a 32-bit address.
    - No backslash at the end of a line, even inside a `//` comment. LF line endings only.
  - After applying, `git status` must show only that file changed.
  - A policy rejection is not stored. The cache key carries a policy version.
  - Builds run in one warm workspace (`state/build-work`, reset to the base each time) under `state/build.lock`, separately from the bench lock.
  - The diff, build log and image are kept in `state/builds/p<policy version>-<base12>-<diffSha256>/`. The image itself is never returned to the buyer.
- Why: The lab knows the exact source of every image it flashes, and never flashes an opaque binary from the internet.
  - Review showed that a ban list of words can be bypassed: comments (`#/**/include`), digraphs (`%:include`), a backslash then a space before the newline, and APIs not on the list (`esp_rom_spiflash_*`, `esp_partition_write`, `WRITE_PERI_REG`). An allow-list closes these without listing them. Every ESP-IDF, ROM, NimBLE and register API name has an underscore or capitals.
  - Residual risk: arithmetic on allowed literals can still form an address inside `ble_adv.c`. This is accepted for a one-session demo with our own agent (M4 plan §5 c).
  - REJECTED exits 0 so the agent can read the reason and retry; `run`'s exit-2 admission rule (D-P1-007) is unchanged.
- Impact on P2 / interface:
  - P2 calls `build` before quoting and quotes only on `ADMITTED`, using `imageSha256`.
  - P2 then dispatches `run --image <imagePath>` as in M3.
  - P2's server needs a third admission kind beside `buggy` and `fixed` (`server/src/bench-record.ts`, `APPROVED_HARDWARE_DIGESTS`).
  - Built images make D-P1-009 reachable: a buyer could build firmware that advertises an empty payload.
  - **Schema gap (found 2026-12-06):** `schema/bench-v1.schema.json` (Gate 0) defines only `health` and `run`. The `build` and `count` records are not in it, so they fail its `oneOf`, and P2's `validateAgainstSchema` would reject them. All `run` records to date still validate (7 FAIL, 9 PASS, 4 INFRA_ERROR). Proposal: after the M3 drills, which freeze the schema, add `build` and `count` branches with fixtures, agreed with P2 and checked by both the runner and the consumer (TRACKER_P1).

## D-P1-011 · Runtime admitted list beside the committed `approved.json`

- Date / status: 2026-12-06 · AGREED (P2 acknowledged 2026-12-06 for M4 after M3 drills)
- Plan says: D-P1-007, an image's SHA-256 must be in `firmware/runner/approved.json`.
- We do instead: `run` admits a digest that is in the committed `approved.json` **or** in `state/admitted.json`. Only `bench.py build` writes `admitted.json`, atomically, with each digest's base commit and `diffSha256`. The committed file is never edited at runtime. `bench.py count --since <UTC>` prints the jobs that flashed Board A (from `phases.log` FLASHED or `flashedSha256`, claimed at or after that time), for the "bench count stays at two" check.
- Why: Each repair has a new digest, and hand-editing a committed allowlist mid-demo is error-prone. `count` reads the bench's own state, so it doesn't depend on P2's database.
- Impact on P2 / interface: P2's own approved-image check must accept digests from a `build` record (or from `state/admitted.json`). `count` is read-only, and P2 can show its output in evidence.

## D-P1-012 · Board A RGB LED in golden and the M4 example

- Date / status: 2026-12-06 · AGREED (P2 acknowledged 2026-12-06: approved M3 images, scanner, and `HIL402-GOLDEN` beacon unchanged; no M3 impact)
- Plan says: Nothing specific. P2's M3 run sheet asks P1 not to modify firmware, the runner or the schema during the joined drills.
- We do instead: A shared component, `firmware/components/board_led`, drives the DevKitC-1 RGB LED (GPIO38) through the official `espressif/led_strip` 3.1.1, the same version and setup as Board B's scanner.
  - Golden shows a green heartbeat once its beacon is advertising.
  - `firmware/example` shows solid yellow after `advertising started`.
  - Both projects commit `dependencies.lock`. The lab's build cleanup now keeps `managed_components/`, so a build doesn't download again.
  - **Unchanged:** `firmware/approved/buggy.bin` and `fixed.bin`, the scanner, the golden beacon payload (`HIL402-GOLDEN`) and its UART line. `health` returned READY with the new golden.
- Why: The bench owner had no visible sign of what Board A is running. The M3 images keep their digests, so P2's hard-coded `APPROVED_HARDWARE_DIGESTS` still hold.
- Impact on P2 / interface: None to the CLI, the schema or the approved digests. The M4 example digest changes from `134b2750…` to `efe4178d…` (see `evidence/p1/4/local/repro.md`).

## D-P1-013 · P1 hosts the public site on Vercel at `silica.kronzter.dev`

- Date / status: 2026-12-06 · AGREED (P2 acknowledged in D-P2-017; verified `https://silica.kronzter.dev` HTTP 200 across `/`, `/simulator`, `/live`, `/docs`, `/agent-guide.txt`)
- Plan says: P2's M5 plan, Task 2: "Deploy the existing Vercel project with root `site/`", set `VITE_JUDGE_SERVICE_URL` and `VITE_CHALLENGE_REPO_URL` before building, and set the judge's `JUDGE_ALLOWED_ORIGIN` to the actual site origin.
- We do instead: The bench owner deployed `site/` to a new Vercel project on P1's account.
  - **Project:** `bench402` (`prj_DNGUG7xgdiI04C1nQ0vT7sYXWDtz`), Git-linked to `kronzter/Bench402`, root directory `site/`, production branch `main`. Every push to `main` redeploys it, using the build settings in `site/vercel.json`.
  - **Domain:** `silica.kronzter.dev`, a DNS-only Cloudflare CNAME to Vercel. It was first served as `console.kronzter.dev`; on 2026-12-06 that DNS record was renamed to `silica` and production was redeployed (`dpl_4Bix2Y9Qqow6CCFvcMZVsPwWt6QS` at `e7cb96a`).
  - **Lab hostname:** `bench402.kronzter.dev` is unchanged. It is still the proxied tunnel to the lab server, and `bench402.eth` still resolves to it.
  - **First deployment:** `dpl_FwzrFk8bHrAjiu6LppJtzuQ8Qh7s` at `0249bc8`, with the same bundle as a local `npm run build`.
  - **Checks:** `/`, `/simulator`, `/live`, `/docs` and `/agent-guide.txt` return 200 over TLS, including direct reloads.
  - **Public data:** the only 64-hex values in `dist/` are six hashes already in committed evidence.
  - **Deliberately left unset for now:** `VITE_JUDGE_SERVICE_URL` and `VITE_CHALLENGE_REPO_URL`. The judge service has no host yet, so the Live panel shows "Live service is not configured".
- Why: No existing bench402 Vercel project was available to P1, and P1 controls the `kronzter.dev` DNS. A separate subdomain keeps the static site apart from the lab endpoint that ENS points to.
- Impact on P2 / interface:
  - When the judge is deployed, start it with `JUDGE_ALLOWED_ORIGIN=https://silica.kronzter.dev`. P1 then sets `VITE_JUDGE_SERVICE_URL` in Vercel and redeploys.
  - `VITE_CHALLENGE_REPO_URL` must point to the public challenge repo before the external rehearsal. The fallback is the full `kronzter/Bench402`, which contains `firmware/demo/` and `repair.patch`.
  - P2 can be added to the Vercel project if P2 wants to manage the deployments.

## D-P1-014 · Public challenge repo `kronzter/bench402-challenge` and a separate guide checkout commit

- Date / status: 2026-12-06 · AGREED (P2 acknowledged 2026-12-06; verified `https://silica.kronzter.dev/agent-guide.txt` checks out `kronzter/bench402-challenge` at `d80ec33277609361135def85cb99f47a782b6e06` and points MCP to `https://judge.kronzter.dev/mcp`; `site` 30/30 tests, typecheck, and lint pass)
- Plan says: The buyer gets "a repo and a name" (AGENTS rule 4), and the agent derives the repair from the bench's finding (M4/M5 plans). The site's agent guide clones `VITE_CHALLENGE_REPO_URL` (fallback: the full `kronzter/Bench402`) and checks out the lab's pinned base `8354774`.
- Problem: At `8354774` the full repo contains `evidence/p1/4/local/repair.patch` (the prepared repair), `firmware/demo/main/ble_adv.c` (the fixed source) and evidence that names the bug. An agent working in that checkout can copy the fix instead of deriving it.
- We do instead:
  - **Challenge repo** `kronzter/bench402-challenge`, first commit `d80ec33277609361135def85cb99f47a782b6e06`. It holds `firmware/example/` and `firmware/components/`, exported from `8354774` with line-ending conversion off. All 14 files are byte-identical to `8354774`; `ble_adv.c` is 1847 bytes. It also has a README with the rules and `.gitattributes` `* -text`, so clones on Windows stay byte-exact.
  - **Left out:** `firmware/demo/`, `firmware/approved/`, the runner, `evidence/` and `docs/`.
  - **Site:** `createBuyerGuide` (`site/src/data/agentGuide.ts`) takes an optional `checkout` commit, read from `VITE_CHALLENGE_COMMIT` in `vite.config.ts` and `DocsPage.tsx`. When it is set, the guide checks out that commit and states that its `firmware/example` matches the lab base `8354774`. When it is unset, or equal to the base, the output is unchanged. Covered by `site/src/data/agentGuide.test.ts`.
  - **No server change:** `precheck_firmware`'s `base` is optional and must equal `8354774` when given (`server/src/public-mcp.ts:385`). The lab still builds every diff against `8354774`.
- Checks: site 30/30 tests, typecheck, lint and build pass. A simulated buyer clones the challenge repo, edits `ble_adv.c` and takes a root-relative `git diff`: LF only, and `git apply --check` succeeds on a worktree at `8354774`.
- Impact on P2 / interface: Vercel gets `VITE_CHALLENGE_REPO_URL=https://github.com/kronzter/bench402-challenge` and `VITE_CHALLENGE_COMMIT=d80ec33…`. The M4 run sheet's clean buyer workspace can use this repo instead of a restricted checkout of the main repo.
- Published 2026-12-06:
  - **GitHub:** the repo is public. An anonymous clone gives `d80ec33` with 17 files, no repair, demo or evidence files, and `ble_adv.c` identical to `8354774`.
  - **Vercel:** both values are set, and production redeployed from `67cddaa` (`dpl_AHsSJ32CMjgeEu5DtpTKFAEnkmqt`).
  - **Live guide:** `https://silica.kronzter.dev/agent-guide.txt` clones the challenge repo at `d80ec33` and names `https://judge.kronzter.dev/mcp`. It mentions the full `kronzter/Bench402` zero times.
