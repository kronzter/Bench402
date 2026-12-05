# bench402 · P2 decisions and plan deviations

P2 records here every choice that departs from, or settles an open point in, MVP_ACTION_PLAN.md, HIL402_TWO_PERSON_PLAN.md, BUILD_V1.md or a tracker. Add the entry before or in the same commit as the change. P1 keeps the matching log in [DECISIONS_P1.md](DECISIONS_P1.md). If an entry changes what P1 builds or consumes, mark it `PROPOSED` until P1 acknowledges, then `AGREED`. An entry that touches the locked Gate 0 interface needs agreement before adoption (see [TRACKER.md](TRACKER.md)).

Template:

```md
## D-P2-NNN · Short title
- Date / status: YYYY-MM-DD · PROPOSED | AGREED | LOCAL (P2-only, no P1 impact) | SUPERSEDED by D-…
- Plan says: <quote or paraphrase, with file and milestone>
- We do instead: <the decision>
- Why: <reason>
- Impact on P1 / interface: <none, or what changes>
```

## D-P2-001 · Accept Python runner and retain required disclosure
- Date / status: 2026-12-05 · LOCAL (P2 acknowledgement)
- Plan says: Accept D-P1-001 and D-P1-005 during 1B.
- We do instead: Accept D-P1-001 with the locked subprocess CLI. D-P1-005 remains unaccepted because the explicit AGENTS.md rule 7 requires recording AI assistance. Preserve human verification and event submission requirements.
- Why: Runner language does not change the interface; a proposed decision cannot override explicit user instructions.
- Impact on P1 / interface: No interface change. Pass the exact admitted binary file and compare its SHA-256, never a rebuilt equivalent. Job IDs accept the schema's full 1–128-character range.

## D-P2-002 · Development checks before operator provisioning
- Date / status: 2026-12-05 · LOCAL
- Plan says: Provision networks concurrently, then close 1B with independent live evidence.
- We do instead: At the user's request, prepare all code and operator instructions first. Run local correctness checks during development, defer signer-dependent and external checks until provisioning, and leave 1B open.
- Why: No registered name, deployed public endpoint or funded Signet signer has been provided.
- Impact on P1 / interface: None. Local results are not live-network proof.


## D-P2-003 · Owner-published HTTP discovery profile
- Date / status: 2026-12-05 · LOCAL
- Plan says: Publish the served transport and verify a chain-specific payee using ENSIP-11.
- We do instead: Use custom text key `agent-endpoint[http]` for the full HTTPS `/health` URL and JSON `agent-context` for service, stable bench ID, recipe and Tachi chain ID. This is an owner-managed demo profile, not a standardized HTTP endpoint key or account-consent proof. No ENSIP-32 compliance claim is made.
- Why: 1B serves read-only HTTP status, with no MCP service or hardware dispatch. The reader requires the matching status body and Sepolia Universal Resolver; it rejects missing chain addresses instead of accepting a default-chain payee.
- Impact on P1 / interface: None. Record ownership and HTTPS hosting remain trusted. ENS writes use the freshly resolved ENSv2 setter interface; v1/mirror resolvers must be provisioned/migrated by the operator.
- Implementation references: [ENS application guide](https://docs.ens.domains/ensv2/tutorial-app-developers/), [readiness](https://docs.ens.domains/web/ensv2-readiness/), [deployment table](https://docs.ens.domains/learn/deployments/). Installed viem 2.58.10; no resolver address override.
