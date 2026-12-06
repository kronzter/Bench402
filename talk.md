# Bench402: quick operator runbook and speaking script

This is an offline, scripted repair demonstration with a real agent source edit.
Discovery, builds, captures, money and light events use fixtures. Say this once at
the beginning and keep the script's `SIMULATION` labels on screen. The local
adapter implements the presentation sequence; it does not start a real MCP server.

## Prepare before recording

Requirements: Python 3 on Linux/macOS, a fresh buggy challenge checkout and a coding agent that
can run shell commands and edit local files. No ESP-IDF, wallet, internet during
the rehearsal, or bench connection is needed.

If you need the challenge checkout, these are **real setup commands**, not part
of the simulated download animation. Run them before recording:

```bash
git clone https://github.com/kronzter/bench402-challenge hil402-challenge
cd hil402-challenge
git checkout d80ec33277609361135def85cb99f47a782b6e06
```

Copy the adapter and both instruction files from this repo into that checkout.
With this repo at `/home/arnav/bench402`, run inside the challenge directory:

```bash
cp /home/arnav/bench402/demo_bench402.py .
cp /home/arnav/bench402/system.md .
cp /home/arnav/bench402/talk.md .
```

Use two terminals in that same checkout. In the first, load `system.md` as the
fresh agent's system instructions using your agent client's supported mechanism.
If it cannot accept system instructions, attach/read the file as task instructions
and describe it that way. In the second, start the presentation lights:

```bash
python3 demo_bench402.py watch
```

The watcher waits for the agent to create `.bench402-demo.json`. Stop it with
Ctrl-C after filming. It shows colored terminal lights. The operator may mirror
them manually on physical LEDs; this script does not control USB or GPIO hardware.

Give the agent this user command:

> Hey, I want you to fix the BLE advertising bug in this challenge repo. Use the
> Bench402 MCP simulation from system.md: reproduce it, pay for the measurement,
> fix it, and buy the same test again. Show me the failure and the passing retest.

Leave `demo_bench402.py`, the instruction files, `.bench402-demo.json` and its `.lock` file out of
the firmware patch. Do not commit the rehearsal state, which includes a source
snapshot. The agent's diff should show exactly three inserted source lines.

## Two-minute speaking path

| Cue | Operator says | Screen / lights |
| --- | --- | --- |
| Opening | “Bench402 lets a coding agent buy a hardware measurement and use the finding to fix firmware. This recording simulates the service and payments; the agent will edit the source.” | Challenge repo and fresh agent. |
| Setup | “I give it the repo and `bench402.eth`. It prepares the test tools and discovers the lab profile.” | Simulated download/setup and ENS profile. Blue. |
| Budget | “One session has 0.06 TestUSD, a 0.02 price per test, and a two-run limit.” | `get_session`. |
| First purchase | “Before the bench can run, the buyer checks the quote and reserves the fee.” | 402 fixture → reservation verification. Amber. |
| First measurement | “The firmware says advertising started. But the scanner packet is flags only: the name never made it into the advertisement.” | `020106`; `FAIL / ADV_NAME_MISSING`. Blue → red. |
| Payment | “FAIL describes the firmware, not the lab's work. The valid measurement still earns the lab its fee.” | First simulated settlement: 0.02. |
| Repair | “Now the agent adds the local-name fields to the primary advertisement. It submits the changed source for the same test.” | Real three-line diff; new source digest. Blue. |
| Second purchase | “Same recipe, same expected name, same session. A new measurement needs a new reservation.” | Second 402 and simulated reservation. Amber. |
| Passing retest | “This packet includes `LabSensor`. The retest passes, and the lab earns the second fee.” | `0201060a094c616253656e736f72`; `PASS / ADV_NAME_MATCH`. Green. |
| Guardrail | “A third purchase is blocked by the two-run cap. The bench count stays at two, and closing returns the unused 0.02.” | Local `RunCapExceeded` check; close receipt. |
| End | “That is the repair loop: measure, pay, fix, measure again. This run used simulated hardware and payments; the actual source patch is on screen.” | Agent final report and diff. |

## Exact expected sequence

```text
prepare → resolve_lab → get_session
precheck_firmware → run_on_hardware --operation baseline
  FAIL / ADV_NAME_MISSING; simulated 0.02 settled
ACTUAL SOURCE EDIT: add fields.name, fields.name_len, fields.name_is_complete
precheck_firmware → run_on_hardware --operation repair
  PASS / ADV_NAME_MATCH; simulated 0.02 settled
simulate_cap → RunCapExceeded; bench execution count 2
get_session → 0.04 earned by lab; 0.02 remains
close_session → simulated 0.02 returned
```

Use one session throughout. The first red light means the firmware failed the
test, not that admission or payment was rejected. The third purchase is the
rejection. Treat the overall fail → fix → pass sequence as the happy path.

## If the recording slips

- Existing state: do not reset the checkout or delete another run's evidence.
  Prefer a fresh challenge directory. Alternatively, use a new `--state NAME.json`
  on **every** adapter call and the watcher, with an unchanged buggy source copy.
- Already fixed source: use a fresh buggy copy; do not stage a failure by changing
  the expected name or manually editing the saved receipt.
- Interrupted paid-run animation: the state stays pending unless a terminal
  receipt was saved. Repeating a completed operation returns its saved receipt
  without another fee. Pending operations stop this fixture rehearsal; inspect
  the state and restart in a fresh directory for filming.
- Admission refuses the repair: insert exactly the three lines in `system.md`,
  immediately before `int rc = ble_gap_adv_set_fields(&fields);`.
- Need it faster: add `--delay 0` to the agent's commands. No actual download or
  firmware compilation is required.
- Physical light automation: terminal lights work now. Until an actual LED
  command is supplied and connected, mirror the cues manually and call them
  presentation lights. Do not imply the boards ran a real measurement.

For an optional evidence comparison, the main repo README links the previously
recorded physical Session 7 FAIL/PASS and Tachi Signet settlements. Label these
as **previously recorded evidence**, separately from this simulation. This
runbook does not establish live service availability or prize eligibility.

Authorship: Codex assisted with this prompt, script and runbook. Human checklist
before filming: read the actual diff, verify both fixture receipts and budget
arithmetic, rehearse the light cues, and confirm the spoken simulation disclosure.

## Local verification record · 2026-12-06

Environment: local Python fixture rehearsal only. Codex ran the adapter against a
temporary copy of the repo's unchanged challenge source, followed the command
sequence above with `--delay 0`, inserted the documented repair in that temporary
copy, and observed `ADV_NAME_MISSING` then `ADV_NAME_MATCH`. The two source hashes
were `569d10707206…` and `a519d1753574…`. Both receipts charged 20,000 fixture
atomic units; the lab total was 40,000, the cap kept execution count at two, and
closing returned 20,000. Checks also covered duplicate delivery, invalid edits,
unadmitted source changes, wrong run ordering and closed-session refusal.
No hardware, Sepolia or Tachi Signet operation ran in this verification. A human
has not yet verified this presentation or the physical light sequence.
