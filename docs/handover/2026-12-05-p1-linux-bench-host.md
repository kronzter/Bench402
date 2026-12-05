# Moving the bench host from Windows to Fedora Linux

2026-12-05. **Deferred until v1 is complete.** The Windows host stays the bench host for milestones 3–5 and the public rehearsal. This is a **plan, not yet run.** Nothing in this note has been tested on Fedora. Today the bench host is Windows: boards on COM8/COM9, ESP-IDF v5.5.2 Python 3.11 environment, status server and Cloudflare tunnel `bench402`. Run the steps below on the Fedora machine, then record the results and a DECISIONS_P1 entry before using the new host for milestone 3.

## What moves

| Piece | On Windows today | On Fedora |
|---|---|---|
| Boards A (DUT) and B (scanner) | USB, CP2102N bridges (VID:PID `10c4:ea60`) on COM8/COM9 | Same boards over USB. Kernel driver `cp210x`, appear as `/dev/ttyUSB*` |
| Private runner `firmware/runner/bench.py` | ESP-IDF v5.5.2 Python 3.11 env, esptool 4.11.dev2 | ESP-IDF v5.5.2 env built on Fedora's Python |
| Golden build `firmware/golden/build/` | Built locally, **not in Git** | Rebuild with `idf.py build` (step 4) |
| Approved images `firmware/approved/{buggy,fixed}.bin` | Committed | Same committed files. **Never rebuild them** |
| Runner state `firmware/runner/state/` | Job history used for duplicate-job protection | Copy across (step 6) |
| Status server `server/` (`GET /health`) | `npm start`, loopback port 4020 | Same, as a systemd service |
| Tunnel `bench402` → `https://bench402.kronzter.dev` | `cloudflared tunnel run` in a terminal | systemd service (step 8) |
| P2 M3 daemon (later) | — | Runs here, calling `bench.py` as a subprocess |

The runner finds boards by the USB bridge serial in `firmware/runner/bench.json`, never by port name. COM8 becoming `/dev/ttyUSB0` needs no code or config change.

## 1. System packages

ESP-IDF lists CentOS/yum packages, and Fedora uses the same names with `dnf`:

```sh
sudo dnf -y update
sudo dnf install -y git wget flex bison gperf python3 python3-pip cmake ninja-build ccache dfu-util libusbx
sudo dnf install -y nodejs npm          # server needs Node >= 22
node --version                          # must print v22 or newer
```

If `node --version` is below 22, install a newer Node (Fedora's `nodejs22`/`nodejs24` packages, or nvm) before continuing. The P2 evidence used Node 25.2.1.

## 2. Board access (USB serial)

The CP2102N driver is in Fedora's kernel. No extra driver is needed.

```sh
sudo usermod -a -G dialout "$USER"      # serial port read/write; log out and back in afterwards
```

Stop ModemManager from probing the bridges. A probe can toggle the lines and reset a board mid-job:

```sh
sudo tee /etc/udev/rules.d/99-bench402.rules >/dev/null <<'EOF'
# bench402: CP2102N bridges on Boards A and B; keep ModemManager off them
SUBSYSTEM=="tty", ATTRS{idVendor}=="10c4", ATTRS{idProduct}=="ea60", ENV{ID_MM_DEVICE_IGNORE}="1", GROUP="dialout", MODE="0660"
EOF
sudo udevadm control --reload-rules && sudo udevadm trigger
```

Plug both boards in, then check after re-login:

```sh
id -nG | grep -w dialout
ls -l /dev/ttyUSB*
```

## 3. ESP-IDF v5.5.2 (runner Python, esptool, golden build)

```sh
mkdir -p ~/esp && cd ~/esp
git clone -b v5.5.2 --recursive https://github.com/espressif/esp-idf.git
cd esp-idf
./install.sh esp32s3
. ~/esp/esp-idf/export.sh               # in every shell that runs the runner or idf.py
```

If `install.sh` rejects Fedora's Python version, install 3.11 (`sudo dnf install -y python3.11`), put it first on `PATH` as `python3`, and rerun `./install.sh esp32s3`. This fallback is not yet tested on Fedora.

Clone the repository (public; no login needed), then add the runner's extra packages into the ESP-IDF environment:

```sh
git clone https://github.com/kronzter/bench402.git ~/bench402
cd ~/bench402
python -m pip install -r firmware/runner/requirements.txt     # filelock, jsonschema
python -m esptool version                                     # expect 4.11.dev2 (ESP-IDF v5.5.2)
```

**Python version deviation:** D-P1-001 names Python 3.11. Fedora ships a newer `python3`, and `install.sh` creates its environment from it, for example `~/.espressif/python_env/idf5.5_py3.1x_env`. Record the actual version in DECISIONS_P1.md. Confirm it with the unit tests in step 5 before any hardware job.

Note the runner interpreter path for P2's daemon (`BENCH402_RUNNER_EXE`):

```sh
command -v python                       # with export.sh active; e.g. ~/.espressif/python_env/idf5.5_py3.1x_env/bin/python
```

## 4. Golden build and approved images

```sh
cd ~/bench402
git pull                                # include the latest pushed commits
. ~/esp/esp-idf/export.sh
idf.py -C firmware/golden build         # creates firmware/golden/build/flash_args, bootloader, partition table, app
sha256sum firmware/approved/buggy.bin firmware/approved/fixed.bin
```

The digests must be the ones in `firmware/runner/approved.json`:

- `buggy.bin`: `517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c`
- `fixed.bin`: `e90211b4306dffa735141b8e69acf12051404450a5c9b6b2351e7fa82ad0e29a`

Golden is not digest-checked. The runner identifies it on air by `goldenMarkerHex`. Job images replace only the app at `0x10000`, so the rebuilt bootloader and partition table must come from the same ESP-IDF version and `sdkconfig.defaults`.

Do **not** reflash Board B. It keeps its scanner and status-light firmware. Rebuild the scanner (`idf.py -C firmware/scanner build`; it fetches `espressif/led_strip` per `dependencies.lock`) only if B ever has to be reflashed.

## 5. Bench checks

```sh
. ~/esp/esp-idf/export.sh
python -m unittest discover -s firmware/runner
python firmware/runner/bench.py health
```

Expected: tests pass, and health prints `health: A on /dev/ttyUSB?, B on /dev/ttyUSB?, golden beacon seen` and then `{"version":1,"source":"hardware","command":"health","benchId":"bench402-01","status":"READY"}`. B's light blinks green when idle. For reference, the same health check on Windows returned READY on 2026-12-05 (A on COM8, B on COM9).

A first real job proves flashing on the new host. It flashes Board A, so the owner must authorize it:

```sh
python firmware/runner/bench.py run --job p1-linux-buggy-01 --recipe ble.adv --image firmware/approved/buggy.bin --expected-name LabSensor
```

Expect `FAIL / ADV_NAME_MISSING`, with golden restored on A afterwards (health READY again). Save it under `evidence/p1/` as a new hardware result.

## 6. State to copy from Windows

Copy over a private channel (`scp` or USB stick), never Git or chat:

| From Windows | To Fedora | Why |
|---|---|---|
| `firmware/runner/state/` | `~/bench402/firmware/runner/state/` (or `$BENCH402_STATE`) | Duplicate-job protection: an old job ID must return its stored record, not reflash |
| `server/.bench-jobs/`, `server/.operations/` | same paths under `~/bench402/server/` | P2 job and chain operation journals. Neither exists on the Windows host as of 2026-12-05. Copy them if they appear before the move; never split one journal across two hosts |
| `C:\Users\harsh\.cloudflared\13dfc410-6c76-41c1-940a-d153afc961d6.json` | `/etc/cloudflared/` | Tunnel credentials (**secret**) |
| `C:\Users\harsh\.cloudflared\config.yml` | `/etc/cloudflared/config.yml` | Tunnel ingress |
| `C:\Users\harsh\.cloudflared\cert.pem` (optional) | `~/.cloudflared/cert.pem` | Only for tunnel management (`create`, `route dns`). Not needed to run |

On Fedora, enable SSH and find the machine's address:

```sh
sudo systemctl enable --now sshd
hostname -I
```

On Windows (PowerShell; OpenSSH `scp` is built in), replace `USER` and `FEDORA_IP`:

```powershell
scp -r C:\Users\harsh\proj\bench402\firmware\runner\state USER@FEDORA_IP:~/bench402/firmware/runner/
scp C:\Users\harsh\.cloudflared\13dfc410-6c76-41c1-940a-d153afc961d6.json C:\Users\harsh\.cloudflared\config.yml USER@FEDORA_IP:~/
scp C:\Users\harsh\.cloudflared\cert.pem USER@FEDORA_IP:~/          # optional
```

On Fedora, move the tunnel files into place:

```sh
sudo mkdir -p /etc/cloudflared
sudo mv ~/13dfc410-6c76-41c1-940a-d153afc961d6.json ~/config.yml /etc/cloudflared/
sudo chmod 600 /etc/cloudflared/13dfc410-6c76-41c1-940a-d153afc961d6.json
mkdir -p ~/.cloudflared && [ -f ~/cert.pem ] && mv ~/cert.pem ~/.cloudflared/ && chmod 600 ~/.cloudflared/cert.pem
```

## 7. Status server as a service

```sh
cd ~/bench402/server && npm ci && npm run check && npm test
sudo tee /etc/systemd/system/bench402-status.service >/dev/null <<EOF
[Unit]
Description=bench402 read-only status server
After=network-online.target

[Service]
User=$USER
WorkingDirectory=$HOME/bench402/server
ExecStart=$(command -v npm) start
Restart=on-failure
# No signer, RPC or wallet variables here: /health must run without them.

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload && sudo systemctl enable --now bench402-status
curl -s http://127.0.0.1:4020/health
```

It listens on loopback `127.0.0.1:4020` by default. Do not set `HOST=0.0.0.0`; the tunnel connects locally.

## 8. Cloudflare tunnel

```sh
curl -fsSL https://pkg.cloudflare.com/cloudflared.repo | sudo tee /etc/yum.repos.d/cloudflared.repo
sudo dnf install -y cloudflared
cloudflared --version
```

The credentials JSON and `config.yml` are already in `/etc/cloudflared/` from step 6. Change the credentials path in `/etc/cloudflared/config.yml` (`sudo nano /etc/cloudflared/config.yml`) so the file reads:

```yaml
tunnel: 13dfc410-6c76-41c1-940a-d153afc961d6
credentials-file: /etc/cloudflared/13dfc410-6c76-41c1-940a-d153afc961d6.json

ingress:
  - hostname: bench402.kronzter.dev
    service: http://localhost:4020
  - service: http_status:404
```

**Stop the Windows tunnel and status server first.** If two hosts run the same tunnel, Cloudflare splits traffic between them. On Windows (PowerShell):

```powershell
Stop-Process -Name cloudflared -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 4020 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess }
```

Then on Fedora:

```sh
cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
sudo cloudflared --config /etc/cloudflared/config.yml service install
sudo systemctl enable --now cloudflared
systemctl status cloudflared --no-pager
curl -s https://bench402.kronzter.dev/health
```

Then repeat the phone check on mobile data, and record the checker and UTC in `evidence/p2/1b/sepolia/endpoint.md`. The hostname and DNS record stay the same.

## 9. Contract tooling (only if contracts are developed on this host)

```sh
curl -L https://foundry.paradigm.xyz | bash
foundryup                               # evidence used Foundry 1.7.1; check `forge --version`
cd ~/bench402/contracts && forge fmt --check && forge lint && forge test --fuzz-runs 512
cd ../server && npm run test:anvil      # needs localhost:18546 free
```

## 10. Cutover order and rollback

1. Steps 1–5 on Fedora while Windows keeps serving. Unplug the boards from Windows only for step 5.
2. Stop the Windows runner usage, the status server and the tunnel. Copy state (step 6).
3. Steps 7–8. Check `/health` locally, through the tunnel, and from a phone on mobile data.
4. Record: DECISIONS_P1 entry for the host move (OS, Python version, `/dev/ttyUSB*`, udev rule) and an update to D-P2-009 (tunnel host). Then add new hardware evidence for the first Linux job.

Rollback: stop `cloudflared` and `bench402-status` on Fedora, move the boards back, and run `cloudflared tunnel run bench402` and `npm start` on Windows again. Nothing on the Cloudflare side changes.

## 11. For P2's M3 daemon on this host

- `BENCH402_RUNNER_EXE`: the ESP-IDF env Python from step 3.
- Runner argv stays as in the [P2→P1 M2 handover](2026-12-05-p2-to-p1-after-m2.md) §2: `<python> <abs path>/firmware/runner/bench.py health|run …`.
- `BENCH402_STATE`: unset (default `firmware/runner/state/`) unless P2 asks for a separate directory. One state directory per bench.
- The `/health` service and tunnel stay read-only (`hardwareDispatchAvailable: false`) until M3 enables paid dispatch.
