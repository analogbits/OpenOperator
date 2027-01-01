# OpenOperator — User Guide & Help

Welcome to **OpenOperator**, an offline-first companion app for the **Epilogue GB Operator** and embedded **mGBA** player. It works on **macOS, Windows, Linux**, and directly in your browser at **[https://analogbits.github.io/OpenOperator/](https://analogbits.github.io/OpenOperator/)**.

---

## 1. Three Ways to Use OpenOperator

### A. With a Real GB Operator & Cartridge
- **Desktop app (macOS / Windows / Linux):** Connects automatically on launch over native USB serial (close **Epilogue Playback** first — only one app can hold the USB port at a time).
- **Web app:** Open **[https://analogbits.github.io/OpenOperator/](https://analogbits.github.io/OpenOperator/)** in **Chrome, Edge, Brave, or Arc** and click **Connect WebUSB** or **Connect Web Serial** in the top bar.

### B. Play Local Folders or ROMs (No Cartridge Needed)
1. Click **`Choose Local Folder`** in the top bar to open a game folder (such as `POKEMON_SLV [AAXE]`) or your `OpenOperator` vault folder — OpenOperator automatically loads the ROM together with its matching `.local.sav` / `.sav` and `.local.rtc`, and writes saves back to that folder via **`Save to Folder`** (or automatically on stop).
2. Or go to **`Play In App (mGBA)` → `Open ROM`** and select any `.gb`, `.gbc`, or `.gba` file (plus an optional `.sav` file together).
3. Play with LCD filters, save states (`S1`/`S2`/`S3`), **`Sync Time`**, rewind, fast-forward (`1×–8×`), and USB/Bluetooth controllers.

### C. Demo / Simulate Mode (No Hardware Needed)
- In the top Connection Bar, pick a preset next to **`Simulate`** and click it to explore every tab offline (Inspector, Save Manager, Peripherals, Diagnostics, Pocket Camera).

---

## 2. Tabs Overview

| Tab | What it does |
| :--- | :--- |
| **Inspector & Backup** | View header title, region, MBC/save chip, RTC/rumble/camera flags, ROM/save CRCs, artwork, **`Dump ROM`**, **`Backup Save (.sav)`**, **`Clear Cache`**, **`Force Re-dump`**, and **`Play Now`**. |
| **Play In App (mGBA)** | Built-in Game Boy / GBC / GBA emulator with Analogue Pocket-style LCD filters, pixel grid slider, aspect ratio, rewind, fast-forward, save states, controller support, and **`Sync Save`** back to cartridge. |
| **Save Manager** | Browse timestamped backups, download `.sav` files, restore any backup safely (mandatory pre-write backup + byte/CRC read-back verification), and (Desktop) directional sync buttons for **iCloud / RetroArch** and **Analogue Pocket SD**. |
| **Play & Sync (External)** | Export a matching `<title>.<ext>` + `<title>.sav` pair to open in SameBoy, mGBA, or RetroArch, then write the updated save back. |
| **Pocket Camera** | Decode all 30 Game Boy Camera photo slots (including soft-deleted slots) and export crisp PNGs. |
| **Peripherals** | Read/sync cartridge **Real-Time Clock (RTC)**, calculate **Pokémon Gen 2 Clock Reset Passwords**, test **Rumble**, and poll **Sensors** (Boktai solar, gyro, tilt, MBC7 accelerometer). |
| **Diagnostics** | 100% read-only health check: auto-refreshes the inserted cart, checks header checksum, double-read pin stability, authenticity, save entropy/CRC, battery/RTC tick health, and **2-pass ROM bank diff** with a plain-English **What's Wrong & Recommended Next Steps** summary. |
| **Flasher** | Helper panel for FlashGBX CLI workflows and launching Epilogue Playback when needed. |

---

## 3. Player & Safety Settings (`Play In App → Settings → Saves & Safety`)

- **Cache ROMs Locally** *(default: On)* — Reuses verified ROM dumps for instant launches. Always checks byte size, GB/GBC `0x148`/`0x149` header bytes, and live 512 B header match before trusting a cached ROM.
- **Auto-Sync Save on Stop** *(default: On)* — Safely flashes your updated `.sav` back to the cartridge when pressing Stop (creates a pre-write backup first).
- **Verify Save is Read Properly** *(default: On)* — Performs a multi-read byte-for-byte comparison when dumping saves to prevent corrupt reads.
- **Verify Save After Writing Process** *(default: On)* — Reads back and byte/CRC-verifies SRAM immediately after every write.
- **RTC data in save file** *(default: Off)* — Keeps `.sav` files strictly standard size (`32,768` B for GB/GBC) for 100% compatibility with real hardware, Analogue Pocket, and emulators. Desktop mode stores a separate 48-byte `.local.rtc` sidecar for RetroArch/iCloud sync.
- **RTC Battery State Emulation** *(default: On)* — Mirrors a physical cart's dry/healthy battery state in mGBA. Turn off to allow time-based events on dry-battery carts.
- **Auto-Sync Game Clock on Launch** *(default: Off)* — Automatically aligns the emulated 48-byte RTC clock and Pokémon Gold / Silver / Crystal (EN) Pokégear clock to your computer or phone's current weekday and time every time a game boots.
- **Dead-Battery Mode** *(default: Off)* — Leave **Off** for carts with a healthy battery so OpenOperator always boots from the live cartridge save and RTC. Turn **On** only if a cart's battery is dead and can't retain saves.

---

## 4. Real-Time Clock (RTC) & Pokémon Gold / Silver / Crystal

### A. While Playing in Browser, Mobile, or Desktop (`Sync Time`)
- Save inside the game (`START → SAVE`), then click **`Sync Time`** in the mGBA Player toolbar (or mobile Handheld bar).
- OpenOperator aligns both the 48-byte emulated MBC3 RTC and Pokémon Gold / Silver / Crystal (EN) Pokégear offset (`0x2044..0x2047` + 16-bit checksum) to your computer or phone's exact weekday, hour, minute, and second, writes the updated `.sav` + `.local.rtc` back to your opened folder (if active), and reloads cleanly to `CONTINUE`.
- Want every session to start synced automatically? Enable **`Play In App → Settings → Saves & Safety → Auto-Sync Game Clock on Launch`**.

### B. Direct Physical Cartridge RTC Sync (`Peripherals`)
1. Open **Peripherals → Real-Time Clock (RTC)** and click **`1. Read RTC`**.
2. On a **flashcart with a real MBC3 RTC** (like **BennVenn MBC3000**), tick **`Allow RTC sync on flashcart`**. *(Unknown reproductions/bootlegs remain blocked.)*
3. Click **`Sync Hardware RTC to System Time`**.
   - OpenOperator backs up your live save first, writes your laptop's exact time to the hardware RTC, verifies read-back, and updates `.local.rtc`.
   - For **Pokémon Gold, Silver, and Crystal (EN)**, OpenOperator **automatically patches** the in-save Pokégear clock offset (`0x2044..0x2047`) and recomputes the 16-bit checksum — **no `Down + Select + B` passcode step needed**.
   - *(The Gen 2 Clock Reset Password tool remains available below it as a manual fallback.)*

---

## 5. Keyboard & Controller Controls (`Play In App`)

| Action | Keyboard | Gamepad |
| :--- | :--- | :--- |
| D-Pad | `Arrow Keys` | D-Pad / Left Stick |
| A / B | `X` / `Z` | South / East button |
| Start / Select | `Enter` / `Backspace` | Start / Select |
| L / R | `A` / `S` | LB / RB |

---

## 6. Mobile Handheld Play & Writing Back to Cartridge (Android & iPhone)

- **Handheld Layout (Screen at Top, Controls at Bottom):** Launching any cartridge or local ROM on a phone automatically enters full-screen **Handheld Mode** (`100dvh`): crisp Game Boy / GBA screen at the top, save-state & cartridge-sync bar in the middle, and a **thumb-slide cross D-Pad** + **thumb-roll B/A cluster** pinned at the bottom (or left/right split controls in landscape). Tap **`Exit`** anytime to return to tabs without stopping your game.
- **Android + Epilogue GB Operator (Direct USB-C Write-Back):**
  1. Plug your Epilogue GB Operator directly into your Android phone/tablet via USB-C and open **[https://analogbits.github.io/OpenOperator/](https://analogbits.github.io/OpenOperator/)** in **Chrome / Edge / Brave**.
  2. Tap **`Connect (WebUSB)`** (or **`Link Reader`** right inside the handheld bar if you started from a local ROM).
  3. Tap **`Write to Cart`** (`Sync Save`) to flash your `.sav` straight back onto the physical cartridge with mandatory pre-write backup and read-back verification.
- **iPhone / iPad (Why Switching Browsers Won't Unlock USB-C + Share Sheet Workflow):**
  - Apple requires **every** browser on iOS/iPadOS (Safari, Chrome, Edge, Brave, Firefox) to use Apple's **WebKit** engine, which strips out both `WebUSB` and `Web Serial` — so installing Chrome or Edge on iPhone **cannot** unlock direct USB-C cartridge access.
  - Native iOS apps like Epilogue's **Retrace** talk to the GB Operator over an OS-mounted USB Ethernet (`CDC-ECM`) interface rather than browser APIs, and Retrace is built for cartridge verification/pricing rather than third-party `.sav` flashing.
  - **Recommended iPhone setup:** Use **Safari → Share → Add to Home Screen** for full-screen handheld play, tap **`Open ROM`** (pick your `.gb`/`.gbc`/`.gba` ROM and `.sav` file together), save inside the game, and tap **`Share .sav`** in the handheld bar to send a clean standard-size `.sav` (`32,768 B` for GB/GBC, no emulator RTC trailer) directly to **iCloud Drive → RetroArch → saves** (or Files / AirDrop), then click **`Sync from iCloud`** or **`Write Save to Cart`** in OpenOperator Desktop (or Epilogue Playback) to flash it straight onto the cartridge.

---

## 7. Known Limitations & Gaps

1. **No Direct Browser-to-USB on iOS / iPadOS:** Blocked OS-wide by Apple's WebKit requirement across all iPhone/iPad browsers. Use **Android (Chrome/Edge/Brave over USB-C WebUSB)** for direct phone-to-cartridge writes, or sync `.sav` via iCloud Drive / Files to Mac or PC.
2. **No WebUSB / Web Serial in Desktop Safari or Firefox:** Use **Chrome, Edge, Brave, or Arc** for browser hardware access, or run the standalone **OpenOperator Desktop App**.
3. **Exclusive USB Device Claim:** Only one app or tab can hold the GB Operator at once (close Epilogue Playback / OpenOperator Desktop / other tabs first).
4. **No Flashcart `ROM_WRITE` in Protocol v1:** The Operator SDK v1 protocol supports reading ROMs and reading/writing `.sav` + RTC, but does not expose raw flashcart ROM flashing. Use **Epilogue Playback** or **FlashGBX** to write new ROMs onto rewritable flashcarts.
5. **Counterfeit RTC Block & Regional Gen 2 Offsets:** Hardware `RTC_WRITE` is blocked on bootleg/repro carts (works on OEM MBC3 and opt-in real-RTC flashcarts like BennVenn MBC3000). Automatic Pokégear clock patching supports **English** Gold/Silver/Crystal; non-English layouts (JP/KOR) are safely skipped to protect save integrity.
6. **Automated Background Folder Sync is Desktop-Only:** One-click iCloud / RetroArch / Analogue Pocket SD folder sync requires the Desktop App; web and mobile use **`Share .sav` / `Export .sav` / `Load .sav`**.

---

## 8. Troubleshooting

- **`OpsdkError: serial port closed` / Won't connect:** Close Epilogue Playback, unplug/replug the USB cable, and reconnect. OpenOperator catches hot-unplugs cleanly without spamming errors.
- **ROM CRC mismatch in Diagnostics:** Check the **What's Wrong & Recommended Next Steps** box. A Pass 1 glitch where Pass 2 matches means the ROM chip is healthy. Persistent diffs across banks indicate dirty contact pins — clean gently with **90%+ isopropyl alcohol** and re-seat firmly.
- **`Custom / Hack` badge on a flashcart or repro:** Normal for ROM hacks (e.g., Clear Crystal) and rewritable flashcarts. OpenOperator skips stock retail box art so modified builds don't collide with official retail metadata. Use **`Force Re-dump`** or **`Clear Cache`** if switching builds that share the same header title/code.
- **Linux permissions:** Add your user to `dialout` (`sudo usermod -aG dialout "$USER"`) for serial access, or add a udev rule for vendor ID `0x16d0` for WebUSB.
- **Can't play in Safari/Firefox with real hardware?** WebUSB/Web Serial requires **Chrome, Edge, Brave, or Arc** — or use the standalone Desktop app. Local ROMs and Simulate Mode work in all browsers.
