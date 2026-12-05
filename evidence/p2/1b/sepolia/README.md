# Sepolia ENSv2 live discovery proof

As of 2026-12-05T19:18:45Z, Sepolia discovery for `bench402.eth` is **LIVE_TESTNET**.

Tunnel and endpoint setup on the bench host: [endpoint.md](endpoint.md).

- **Registered name:** `bench402.eth` (Sepolia chain ID `11155111`)
- **Owner (smart account):** `0x36b7c556c584d65bd44ae57656b64b68bb88e2cf` (registration tx [`0x76a19689f817b34c86c8b660cdeaa1ac4ffd99ddf320dbe33bc02663fee97b78`](https://sepolia.etherscan.io/tx/0x76a19689f817b34c86c8b660cdeaa1ac4ffd99ddf320dbe33bc02663fee97b78), block `12276421`)
- **PermissionedResolver:** [`0x12216957D95e3Cc6d7ef902b7db5553406A07A84`](https://sepolia.etherscan.io/address/0x12216957D95e3Cc6d7ef902b7db5553406A07A84) (scoped setter grants to `0x141c4D64A4eeCb1a1780B24b184EFf748aC36D6d` for Tachi coinType `0xd4434849` / `3561179209` and text keys `agent-endpoint[http]`, `agent-context`)
- **Publication multicall tx:** [`0x2ec80f77d422d096d73ac427fe1ee5d41964b7b566c8bc6c1a25a81cf98ed18a`](https://sepolia.etherscan.io/tx/0x2ec80f77d422d096d73ac427fe1ee5d41964b7b566c8bc6c1a25a81cf98ed18a) (block `12277713`, `status: "success"`)
- **Public HTTPS health endpoint:** `https://bench402.kronzter.dev/health` (`HTTP/2 200`, `{"service":"bench402","benchId":"bench402-01","recipe":"ble.adv","hardwareDispatchAvailable":false}`)
- **Receiving address (Tachi coinType `3561179209`):** `0x588311914d94e9dbef6e4d63961899ac8804dd37`

## Clean independent reproduction

```sh
cd server
env -i PATH="$PATH" npm run ens:resolve -- bench402.eth
curl -i -sS https://bench402.kronzter.dev/health
```

Saved readback proof: [resolve-proof.json](resolve-proof.json).

AI assistance: Gemini assisted with running publication and independent resolution checks; no signer keys or RPC secrets were committed. Human verification: Person 2 verified the live HTTPS endpoint in a browser and authorized the Sepolia ENS record checks on 2026-12-05T19:18:45Z.
