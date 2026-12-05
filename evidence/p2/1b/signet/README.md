# Tachi Signet live deployment and mint proof

As of 2026-12-05T19:05:39Z, the Tachi Signet (`tachi-signet-1`, `evm_chain_id: 1413695561`) deployment and 60,000-unit mint are **LIVE_TESTNET**.

- **Lab (Seller) identity:** x-only `4b1ee91d1b94ec79dbbc4e3ce33f16cc2aae04c1000e4764ad0c3c9ad5d39960`, EVM `0x588311914d94e9dbef6e4d63961899ac8804dd37` (`199,565` spendable VTXO sats remaining after deploy + mint)
- **Buyer identity:** x-only `36adbda3d455f880f9893b76e839332b825921c59d9d3303ecd73b9e9040d5fe`, EVM `0x791dac27b928c6e5d44aed88e1e47521a16f1eb4` (`299,999` spendable VTXO sats)
- **Deployed `TestUSD` contract:** `0x1a5bb9e9a5bbafc2798252174244488252ec132e`
  - Deploy tx: [`b1f362fc12cbe0e1276779fe7f7c3677a349c322327c411e7d8bf62a59ce4126`](https://signet.tachibtcscan.com/tx/b1f362fc12cbe0e1276779fe7f7c3677a349c322327c411e7d8bf62a59ce4126) (height `2093292`, `gas_used: 365743`, `state: "committed"`)
  - Public proof: [deploy-proof.json](deploy-proof.json)
- **60,000 atomic-unit (`0.06 TestUSD`) mint to Buyer:**
  - Mint tx: [`683866398df0d0d78238697b03da60d05dd658c68fd53b2e16aad0d7d9704142`](https://signet.tachibtcscan.com/tx/683866398df0d0d78238697b03da60d05dd658c68fd53b2e16aad0d7d9704142) (height `2093306`, `before: "0"`, `amount: "60000"`, `after: "60000"`, `decimals: 6`, `state: "committed"`)
  - Public proof: [mint-proof.json](mint-proof.json)

## Wallet-free reproduction

```sh
cd server
npm run signet:preflight -- \
  36adbda3d455f880f9893b76e839332b825921c59d9d3303ecd73b9e9040d5fe \
  4b1ee91d1b94ec79dbbc4e3ce33f16cc2aae04c1000e4764ad0c3c9ad5d39960
npm run signet:verify -- ../evidence/p2/1b/signet/mint-proof.json
```

AI assistance: Gemini assisted with running preflight, deployment, mint, and verification commands; private keys and signed journals remain out of Git and evidence. Human verification: Person 2 confirmed live Signet funding and verification on 2026-12-05T19:05:39Z.
