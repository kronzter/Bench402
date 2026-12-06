# M5 P1 evidence

## Foundry and Anvil checks on the bench host (M5 Task 1 carry-over)

This was P2's open item: "Run `contracts/` Foundry checks and `npm --prefix server run test:anvil` on a host with Foundry installed". It ran on the Windows bench host on 2026-12-06 at `main` `9ec3dcc`, with `forge` and `anvil` 1.7.1 and Solc 0.8.30. Environment: **Anvil only / local**. No Signet or hardware was involved.

| Command | Observed |
|---|---|
| `forge fmt --check` (in `contracts/` of this checkout) | Exit 1, because every line differs. **Cause: line endings, not formatting.** This checkout uses `core.autocrlf=true`, so all four `.sol` files are CRLF on disk (266, 65, 402 and 83 CR bytes), while Git stores LF |
| `forge fmt --check` on `git -c core.autocrlf=false archive HEAD contracts` (an LF export, 0 CR bytes) | **Exit 0**. The committed sources are correctly formatted |
| `forge lint` | Exit 0. Compiled 4 files with Solc 0.8.30 and reported no findings |
| `forge test --fuzz-runs 512` (LF export) | **26 passed, 0 failed, 0 skipped.** `SessionGuard` 20/20 (`testFuzzTerminalConservation` 512 runs) and `TestUSD` 6/6 (`testFuzzTransferConservation` 512 runs) ([forge-test.txt](forge-test.txt)) |
| `npm --prefix server run test:anvil` | All three scripts complete, and `anvil-m4-check.ts` exits 0 on its own ([test-anvil.txt](test-anvil.txt)). No stray `anvil` process afterwards. Results: |
| | `anvil-check`: two settlements paid 40000, the remaining 20000 returned, and a third distinct quote's simulation reverted `RunCapExceeded`. Lab refund and buyer timeout each returned 20000, with escrow at zero |
| | `anvil-m3-check`: a client refusal sent 0 transactions. A post-reserve INFRA_ERROR refunded 20000 and still consumed the run slot. The third run's simulated `RunCapExceeded` is told apart from a committed revert. At the timeout boundary, deadline − 1 is refused and the exact deadline is claimed |
| | `anvil-m4-check`: MCP FAIL/PASS settled (+40000 lab), the third attempt's simulation gave `RunCapExceeded` (`0xcd270357`, 2 executions), close returned 20000, escrow 0 |

A note for anyone running `forge fmt --check` on Windows: use an LF checkout, either `git -c core.autocrlf=false` or a `*.sol text eol=lf` rule in `.gitattributes`. Otherwise the check fails on line endings alone.
