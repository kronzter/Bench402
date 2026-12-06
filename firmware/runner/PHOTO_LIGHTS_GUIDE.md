# Bench402 Photo & LED Staging Guide (P1 Bench Host)

Use `photo_lights.py` on P1's Windows bench laptop to hold **every LED color and state combination** on Board A and Board B cleanly for still photography and B-roll—without burning a paid Signet run or rushing during the live demo recording.

> **Safety:** `photo_lights.py` acquires `firmware/runner/state/bench.lock` so it cannot collide with a paid `lab-worker` job, and it **automatically restores `golden` firmware on Board A** when it finishes or on `Ctrl+C`. Before running it, pause `status.ts` / `lab-worker` (or confirm no external judging run is active).

---

## 1. Quick Start on P1's Windows Laptop

From `C:\Users\harsh\proj\bench402`:

```powershell
$PY = "C:\Users\harsh\.espressif\python_env\idf5.5_py3.11_env\Scripts\python.exe"

# Interactive walkthrough of all 6 LED scenes (press Enter between shots):
& $PY firmware\runner\photo_lights.py

# Hands-free mode if shooting solo with a phone (holds each scene 20 s):
& $PY firmware\runner\photo_lights.py --hold-s 20

# Jump straight to the signature DEMO_SCRIPT.md hero shot (A Solid Yellow + B Solid Blue):
& $PY firmware\runner\photo_lights.py --scene measure --hold-s 30
```

If no `firmware\example` `.bin` is found in `firmware\example\build\` or `firmware\runner\state\builds\`, pass `--build` once (or `--app <path\to\app.bin>`):

```powershell
& $PY firmware\runner\photo_lights.py --scene measure --build --hold-s 30
```

---

## 2. Every LED State & When to Use It in the Demo / Photos

| Scene (`--scene`) | Board A (Advertiser) | Board B (Scanner) | Meaning in Bench402 & `DEMO_SCRIPT.md` |
| :--- | :--- | :--- | :--- |
| `idle` | **Green heartbeat** (100 ms every 2 s) | **Green heartbeat** (100 ms every 2 s) | Bench healthy & idle (`golden` on A, B listening ready). Good for intro / "bench online" shot. |
| `control-scan` | **Green heartbeat** | **Solid blue** (held until Enter) | Health probe / pre-run golden control beacon verification (`HIL402-GOLDEN`). |
| `measure` *(hero shot)* | **Solid yellow** | **Solid blue** (held until Enter) | **Active measurement (`0:55–1:35` & `2:02–2:38`)** — covers both baseline **FAIL** (`ADV_NAME_MISSING`) and repaired **PASS** (`ADV_NAME_MATCH`), since both run the `example` firmware while B captures for 5 s. |
| `dut-idle` | **Solid yellow** | **Green heartbeat** | DUT advertising between capture windows (shows A stayed yellow while B finished scanning). |
| `b-boot-red` | *(any)* | **Red blink** (~0.3–0.8 s on reset) | Scanner radio not ready / booting (`s_ready = false`). Best captured via 60fps video or burst right as the script pulses reset. |
| `a-off` | **RGB off** (red PWR LED only) | **Green heartbeat** | Pre-LED `approved/buggy.bin` baseline / powered-only state. |
| *(manual unplug)* | **Solid yellow** (or green) | **All LEDs off** (unplugged) | **Drill 1 (`CAPTURE_INTERRUPTED` / `SCANNER_UNAVAILABLE`)** — shoot `measure` first, then unplug Board B's USB cable for the "What if the lab itself fails?" shot (`3:08–3:35`). |

---

## 3. How to Shoot Better Photos (Inspired by the Reference Shots)

Our ESP32-S3 DevKitC-1 LEDs run at **`DIM = 12`** (~5% brightness) in `board_led.c` and `status_led.c`, which washes out easily under bright room lighting. Follow these steps to get crisp, high-contrast shots like the Kagi Wallet reference photos:

### Lighting & Camera Exposure (Crucial for `DIM = 12` LEDs)
1. **Kill direct overhead lights and never use flash.** Shoot in **dim / diffused room light** (or shade the boards with a book/cardboard) so the yellow, blue, green, and red LEDs stay saturated instead of looking white.
2. **Lock exposure down (`-0.7` to `-1.5 EV`):** On your phone camera, **tap and hold on the glowing RGB LED** (not the dark desk!) to lock AE/AF, then slide the brightness sun icon down. This prevents the glowing LED from clipping to pure white.
3. **Optional 10-second diffuser trick:** Lay a tiny square of **matte white paper, tracing paper, or frosted Scotch tape** ~2 mm above or loosely over the tiny SMD RGB LED—it turns a harsh pinpoint dot into an even, readable colored glow on camera.
4. **Catching the 100 ms green heartbeat (`idle` / `control-scan`):** Don't try to time a single tap. Shoot **4K 60fps video** (or **Burst / Live Photo**) for 4 seconds and export the cleanest frame where green is lit—or use a `1.5–2 s` exposure with the phone propped steady.

### Framing & Composition (Matching the Reference Style)
1. **Clean matte desk + tidy cables:** Clear everything else off the table. Route Board A and Board B's USB cables straight out the left/right edges of the frame (just like the reference shots).
2. **Use the phone's `2x` lens from ~35 cm away:** Avoids wide-angle distortion, keeps both boards sharp edge-to-edge, and keeps your hand/phone shadow off the boards.
3. **Bold, matte paper labels:** Keep **A · Advertiser** and **B · Scanner** in thick black marker on matte cardstock/sticky notes placed neatly below each board—never glossy paper and never covering the PCB antenna or GPIO38 RGB LED.
4. **Shot list to grab in one 5-minute session:**
   - **Shot 1 (Top-down Hero):** `measure` (**A Solid Yellow + B Solid Blue**) from straight overhead (90°), both labels clearly legible.
   - **Shot 2 (45° Hero + Phone in Frame):** `measure` (**A Solid Yellow + B Solid Blue**) with a phone in the bottom-center showing **nRF Connect** (`LabSensor` vs raw `020106`) or `https://silica.kronzter.dev/live`—matching the Kagi Wallet phone+boards composition.
   - **Shot 3 (Control / Ready Pair):** `idle` (**Green + Green**) and `control-scan` (**A Green + B Solid Blue**).
   - **Shot 4 (Fault / Refund Drill):** Leave A **Solid Yellow** (or Green) and unplug Board B's USB cable so B goes completely dark beside it.
   - **Shot 5 (Macro Close-ups):** Tight `2x` close-ups of Board A (**Solid Yellow**) and Board B (**Solid Blue**) individually for clean video cutaways and slides.
