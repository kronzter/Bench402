# 1B public HTTPS endpoint — reachable (hosting only)

This covers provisioning item 3 (public HTTPS endpoint) only. P2 later published this URL as `agent-endpoint[http]` on `bench402.eth`; the discovery proof is in [README.md](README.md), and 1B is `LIVE_TESTNET`. Hosting decision: [D-P2-009](../../../../DECISIONS_P2.md#d-p2-009--p1-operator-provisions-the-1b-public-endpoint-via-a-cloudflare-named-tunnel).

| Field | Value |
|---|---|
| URL | `https://bench402.kronzter.dev/health` |
| Transport | Cloudflare named tunnel `bench402`, ID `13dfc410-6c76-41c1-940a-d153afc961d6`, `cloudflared` 2026.12.0, proxied CNAME on `kronzter.dev` |
| Ingress | `bench402.kronzter.dev` → `http://localhost:4020`; every other host or path → 404 |
| Origin | `server/` `npm start` (`node --import tsx src/status.ts`), loopback `127.0.0.1:4020`, no `HOST` override, no signer/RPC variables in its environment |
| Host | Windows bench host for v1 (a Linux move is deferred until after v1) |
| Source revision | `fd9a6ef` |

## Observations

| UTC | Client | Command / action | Result |
|---|---|---|---|
| 2026-12-05T16:53:26–28Z | bench host | `cloudflared tunnel run bench402` | 4 tunnel connections registered (QUIC, `bom03`/`bom06`/`bom10`/`bom11`) |
| 2026-12-05 ~16:54Z | bench host | `curl -s http://127.0.0.1:4020/health` | `{"service":"bench402","benchId":"bench402-01","recipe":"ble.adv","hardwareDispatchAvailable":false}` |
| 2026-12-05 ~16:54Z | bench host (through Cloudflare edge) | `curl -s https://bench402.kronzter.dev/health` | HTTP 200, same body as above |
| 2026-12-05 ~16:54Z | bench host | `curl -s -o /dev/null -w '%{http_code}' https://bench402.kronzter.dev/nope` | `404` |
| 2026-12-05, reported 16:59Z | **Human check:** owner (Harshal Mehta), phone browser | Opened `https://bench402.kronzter.dev/health` | Reported working. Network type (mobile data or other) was not recorded. |
| 2026-12-05T19:31:45Z | bench host (through Cloudflare edge), rev `0a62e0b` | `curl -sS -i https://bench402.kronzter.dev/health` | HTTP 200 via Cloudflare (`CF-RAY …-SIN`) |
| 2026-12-05T19:31:50Z | bench host, clean env (`env -i PATH`), rev `0a62e0b` | `npm run ens:resolve -- bench402.eth` (from `server/`) | exit 0; endpoint `https://bench402.kronzter.dev/health`, receiving coin type `3561179209`, address `0x5883…dd37`, health body as above. P1 reproduction of P2's discovery proof |

The body matches the runbook acceptance: service `bench402`, bench ID `bench402-01`, recipe `ble.adv`, `hardwareDispatchAvailable: false`.

## Limitations

- The endpoint is up only while both the status server and the tunnel are running. Neither is installed as a persistent service yet, so the URL is not yet stable across reboots.
- The tunnel credentials file and `cert.pem` live only in the operator's `~/.cloudflared/`, outside Git.
- Published as `agent-endpoint[http]` on `bench402.eth` (publication tx `0x2ec80f77…`, see [README.md](README.md)). Before milestone 3, install the status server and tunnel as persistent services so the URL survives reboots.
