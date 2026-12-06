# Bench402 and ENSv2

**A name tells the buyer where to send work and which lab wallet should receive payment.**

[Overview](../../README.md) · [Whitepaper](../../whitepaper.md) · [Tachi](tachi.md)

## From a name to a purchase

The coding agent starts with `bench402.eth`. ENS resolution supplies the lab endpoint and payment profile, which the buyer checks against the responding service and its HTTP 402 quote. A named identity therefore participates in both discovery and purchase validation.

```mermaid
flowchart LR
    Name["bench402.eth on Sepolia"] --> Resolver["Permissioned Resolver"]
    Resolver --> Endpoint["Lab HTTP endpoint"]
    Resolver --> Context["Service context"]
    Resolver --> Payee["Tachi address record"]
    Endpoint --> Check["Validate identity and quote"]
    Context --> Check
    Payee --> Check
    Check --> Reserve["Reserve on Tachi Signet"]
```

## Records used in the paid demo

| Record | Role |
| --- | --- |
| `agent-endpoint[http]` | Bench-specific HTTP health endpoint, from which the buyer derives the runs route on the verified origin |
| `agent-context` | Service profile including bench identity, recipe, chain and contract configuration |
| Address record, coin type `3561179209` | Tachi receiving address, using the EVM chain-specific address convention |

The paid hardware session uses live name resolution on Sepolia. The buyer checks endpoint origin, lab identity, token, guard and payee policy before reserving. The public challenge still connects its MCP client to the published judge URL. The additional ENS-to-MCP discovery command has a separate publication and verification status below.

`agent-context` and protocol-specific endpoint records appear in the ENSIP-26 draft. Our `http` protocol label and the JSON fields inside the profile are Bench402-specific choices. The chain-specific payout uses the ENSIP-11 convention. [Agent text records](https://docs.ens.domains/ensip/26/) · [Chain-specific addresses](https://docs.ens.domains/ensip/11/)

## Resolver permissions

The recorded deployment uses Permissioned Resolver `0x12216957D95e3Cc6d7ef902b7db5553406A07A84`. The owner granted a publishing key scoped setter access for the HTTP endpoint, service context and Tachi address type. This keeps administration of the name with the owner while permitting operational record updates.

Setter permissions apply at the resolver’s record-type scope. Restricting a writer to particular groups of names requires appropriate resolver separation. The later status-only-key drill is a separate pending demonstration. [ENSv2 resolver permissions](https://docs.ens.domains/ensv2/permissioned-resolver/) · [Recorded publication and roles](../../evidence/p2/1b/sepolia/README.md)

## Recorded proof

| Step | Evidence |
| --- | --- |
| Register `bench402.eth` on Sepolia | [Registration transaction](https://sepolia.etherscan.io/tx/0x76a19689f817b34c86c8b660cdeaa1ac4ffd99ddf320dbe33bc02663fee97b78) |
| Publish endpoint, context and receiving address | [Publication multicall](https://sepolia.etherscan.io/tx/0x2ec80f77d422d096d73ac427fe1ee5d41964b7b566c8bc6c1a25a81cf98ed18a) |
| Read records from an independent client | [Saved resolution proof](../../evidence/p2/1b/sepolia/resolve-proof.json) |
| Extend profile with deployed payment contracts | [Profile proof](../../evidence/p2/3/ens-profile-proof.json) |
| Use discovery for paid physical work | [Joined Session 7 evidence](../../evidence/p2/5/README.md) |

From a configured server checkout, the read-only resolution command is below. Its success depends on the current RPC and lab availability checks.

```bash
npm --prefix server run ens:resolve -- bench402.eth
```

Implementation uses viem 2.58.10 with the Sepolia ENS client, profile parser and buyer checks. [ENS client](../../server/src/ens-client.ts) · [Profile parsing](../../server/src/bench-record.ts) · [Discovery](../../server/src/discovery.ts)

## Additional integrations and their status

The December 6 extension index records local implementation and read-only probes for the following additions.

| Addition | Recorded status |
| --- | --- |
| `ens:connect`, reading `agent-endpoint[mcp]` | Local checks passed; record publication and external live handshake pending |
| `ens:verify-receipt`, reading `hil.receipt` | Local checks passed against historical Signet evidence; receipt publication pending |
| Fresh key permitted to update only `hil.status` | Operator grant and live authorization demonstration pending |

The saved live probe found those three text records unset. Existing core discovery and paid hardware evidence remain independently documented above. Consult the [extension evidence index](../../evidence/p2/ens-integrations/README.md) and [operator runbook](../handover/2026-12-06-ens-integrations-runbook.md) for exact commands and prerequisites.

## Developer experience

The team found ENSv2 seamless to integrate. A single name connected the service endpoint, lab profile and chain-specific receiving address. Scoped publishing permissions fit the operational need to maintain those records while keeping name administration with its owner.

The official agent-text-record and resolver documentation already provides conventions and examples for discovery and delegated writes. Our integration adds a concrete use of those building blocks, a coding agent finding a physical service and checking its payment destination before buying a test. [Official application guide](https://docs.ens.domains/ensv2/tutorial-app-developers/)

## Trust boundary

A resolved record is the name’s published claim. The buyer also checks the service’s response and its configured payment policy. Name resolution, service reachability, and successful delivery each have their own verification step. A saved ENS proof carries its observation date, while live purchases resolve the service afresh.
