# OpenOperator

An open-source, **offline-first** replacement for Epilogue Playback built on the **Epilogue Operator SDK (`@epilogue/opsdk`)** — **no accounts, no telemetry, no cloud dependencies**.

- **Web App (zero install):** [https://analogbits.github.io/OpenOperator/](https://analogbits.github.io/OpenOperator/)
  - Real GB Operator hardware via **WebUSB** (recommended, full bulk speed) & **Web Serial** (4 KiB burst-paced) in **Chrome, Edge, Brave, and Arc** on **macOS, Windows, Linux, and Android (USB-C WebUSB)**
  - **Mobile Handheld Mode (`100dvh`):** Screen pinned at top, thumb-slide cross D-Pad & thumb-roll B/A controls at bottom, plus **`Write to Cart`** (Android USB-C) and **`Share .sav`** (iOS/Android Share Sheet)
  - **Embedded mGBA (WebAssembly)** powered by COOP/COEP via `coi-serviceworker.js`
  - **Local ROMs & Simulate Mode** work offline in any modern browser (including Safari, Firefox, and iPhone/iPad)
- **Full User Guide:** See [HELP.md](HELP.md) (also built right into the app's **Help** tab).
- **Desktop Apps (macOS / Windows / Linux):** **[Download Latest Release (`v0.4.10`)](https://github.com/analogbits/OpenOperator/releases/latest)**
  - Built & published automatically by GitHub Actions across all three platforms:
    - **macOS (`arm64`):** `.dmg`, `.zip`
    - **Windows (`x64`):** `.exe` installer (`nsis`), portable `.exe`
    - **Linux (`x64`):** `.AppImage`, `.deb`

> **Privacy & offline guarantee:** OpenOperator ships with a strict Content-Security-Policy (`default-src 'self'; connect-src 'self'`). Zero telemetry, accounts, or external runtime calls occur in the web app.

---

## Key Features

### Safe Cartridge & Save Handling
- **Playback-safe standard `.sav` files:** Keeps `.sav` files strictly power-of-two size (`32,768` B for GB/GBC) by default for 100% compatibility with real hardware, Analogue Pocket, and other emulators.
- **Optional `RTC data in save file` toggle** *(default: Off)* with explicit compatibility warning.
- **Read/Write Verification** *(both default: On)*:
  - **Verify Save is Read Properly:** Multi-read byte-for-byte comparison on `.sav` dumps to prevent corrupt reads.
  - **Verify Save After Writing Process:** Immediate read-back byte + hardware CRC-32 verification after every write.
- **Mandatory Pre-Write Backups & Zero Auto-Retry:** Every destructive save write verifies cartridge identity (`sameCartridge()`), persists a timestamped backup *before* touching cartridge memory, writes once, and never auto-retries on error.
- **Separate 48-byte `.rtc` Sidecar Sync:** Desktop mode writes `<game>.local.rtc` alongside `<game>.local.sav` so RetroArch / iCloud / Analogue Pocket stay time-synced without bloating `.sav`.

### Real-Time Clock (RTC) & Pokémon Gen 2 Support
- **Live cartridge RTC seeding in mGBA:** Embedded mGBA boots from the physical cartridge's live hardware RTC registers.
- **RTC Battery State Emulation** *(default: On)*: Mirrors a physical cartridge's dry/healthy battery state in mGBA (disable to allow time-based events on dry-battery carts).
- **Preserve Hardware RTC across `writeSave()`:** Snapshots and restores genuine MBC3 RTC registers if a save write drifts or halts the clock.
- **Opt-in `Sync Hardware RTC to System Time`:** Explicitly gated behind a verified save backup, with an opt-in **`Allow RTC sync on flashcart`** override for real MBC3 flashcarts (e.g., **BennVenn MBC3000**). Unknown reproductions/bootlegs remain blocked.
- **1-Click In-Player `Sync Time` & `Auto-Sync Game Clock on Launch`:** Aligns both the 48-byte emulated MBC3 RTC and Pokémon Gold / Silver / Crystal (EN) Pokégear clock to your computer or phone's exact weekday and time right from `Play In App (mGBA)` (desktop dock & mobile handheld bar), writing updated `.sav` + `.local.rtc` back to your opened folder automatically.
- **Play Local Folders (`Choose Local Folder`):** Open a single game folder (e.g. `POKEMON_SLV [AAXE]`) or a multi-game vault folder in both Browser and Desktop apps to launch ROMs with their connected `.local.sav` / `.sav` + `.local.rtc` and save straight back to disk.
- **Automatic Pokémon Gold / Silver / Crystal (EN) Pokégear Sync:** Automatically patches `wStartDay/Hour/Minute/Second` (`0x2044..0x2047`) and recomputes the 16-bit primary checksum (`0x2D69` for GS, `0x2D0D` for Crystal) so Pokégear matches your laptop clock immediately — **no manual `Down + Select + B` passcode step needed** *(password calculator remains available as a fallback)*.

### ROM-Hack & Flashcart Safety
- **Authenticity & Rewritable Cartridge Status Pill:** Displays live **`● Official / Unofficial cartridge`** and **`● Read-only / Rewritable / Non-rewritable cartridge`** indicators across Inspector, Top Bar, and Flasher — promoting powered in-session `sessionBegin()` hardware flags and offering a 1-click **Cartridge Hardware Type** selector (persisted in `meta.json` & `localStorage`) for stealth flashcarts like **BennVenn MBC3000** whose CPLD emulates OEM Nintendo MBC3 on passive `@epilogue/opsdk` reads.
- **Cache verification:** Compares cached ROM size, GB/GBC `0x148`/`0x149` header bytes, and live 512 B header bytes before launching cached dumps.
- **Manual cache controls:** **`Force Re-dump`** (bypass cache) and **`Clear Cache`** buttons right in Inspector / mGBA Player.
- **ROM-hack identification:** Flags unofficial/rewritable carts with a **`Custom / Hack`** badge and skips retail box art/titles unless CRC-32 matches a known retail dump.
- **Sanitised mGBA paths & real error logs:** Strips brackets/special chars before loading into Emscripten FS and captures actual mGBA error output on failure.
- **Graceful hot-unplug handling:** Guards serial polling and emits a single clean disconnect event instead of spamming `OpsdkError: serial port closed`.

### Deep Cartridge Diagnostics & Artwork
- **Auto-refresh on `Run Diagnostics`:** Always re-reads the currently inserted cartridge first in case carts were swapped.
- **Automatic 2-pass ROM bank diff:** On any CRC mismatch, runs a second full dump, compares by 16 KiB bank, checks the GB/GBC 16-bit global checksum (`0x14E..0x14F`), and isolates transient pin glitches vs. unstable banks.
- **Plain-English overview:** Displays a **What's Wrong & Recommended Next Steps** summary card for any warning or failure.
- **Full-catalog box art (Desktop):** Uses GitHub's Git Trees API (`/git/trees/master?recursive=1`) with classic DMG aliases (e.g., `MARIOLAND2`), avoiding the 1,000-entry Contents API cap.

---

## Development & Build Commands

### Requirements
- **Node.js 20+**
- **Chromium browser** (Chrome, Edge, Brave, Arc) for WebUSB / Web Serial hardware access
- **GB Operator firmware 10.1.0+** for `@epilogue/opsdk` commands

```bash
npm install
npm run dev                  # Start local web dev server (http://127.0.0.1:5173)
npm run typecheck            # TypeScript check
npm test                     # Run all 40+ unit tests
npm run build                # Build web bundle (dist/) + clean-room Electron bridge
npm run preview              # Preview production web build locally
```

### Desktop Packaging
```bash
npm run electron:start       # Build & launch Electron desktop app
npm run electron:build       # macOS unpacked app (release/mac-arm64/OpenOperator.app)
npm run electron:build:mac   # macOS .dmg + .zip
npm run electron:build:win   # Windows NSIS .exe + portable .exe
npm run electron:build:linux # Linux .AppImage + .deb
```

> **Note on `vendor/opsdk`:** The upstream `@epilogue/opsdk` runtime is excluded via `.gitignore`. When `vendor/opsdk` is absent (such as on public clones and GitHub Actions CI builds), OpenOperator Desktop automatically uses its built-in MIT clean-room serial/WebUSB protocol implementation (`src/lib/operator/cleanRoomOperator.ts` + `nodeCleanRoom.ts`).

---

## Platform Compatibility, Known Limitations & Gaps

| Platform / Environment | Play Local ROMs & Simulate | Direct USB GB Operator Read & `.sav` Write-Back | Notes |
| :--- | :---: | :---: | :--- |
| **Desktop App** (macOS / Windows / Linux) | Yes | **Yes** | Native USB serial + automated iCloud / RetroArch / Analogue Pocket SD sync |
| **Desktop Browser — Chrome / Edge / Brave / Arc** | Yes | **Yes** | **WebUSB** (recommended, full bulk speed on Interface 5) & **Web Serial** (4 KiB burst-paced) |
| **Android — Chrome / Edge / Brave (USB-C OTG)** | Yes | **Yes (WebUSB)** | Plug GB Operator directly into Android USB-C → `Connect (WebUSB)` → `Write to Cart` |
| **Desktop Browser — Safari / Firefox** | Yes | **No** | Safari & Firefox do not implement WebUSB or Web Serial |
| **iPhone / iPad (iOS / iPadOS — *All* Browsers)** | Yes | **No (Apple OS limit)** | Use **`Share .sav`** → iCloud Drive (`RetroArch/saves`) / Files → write back on Mac/PC/Android |

### Important Advisories & Current Gaps

1. **iPhone / iPad (Why Chrome, Edge, or Brave on iOS still cannot talk to the USB-C GB Operator):**
   - Apple requires **every** browser on iOS and iPadOS (Safari, Chrome, Edge, Brave, Opera, Firefox) to use Apple's **WebKit** engine rather than real Chromium/Gecko, and WebKit omits both `WebUSB` and `Web Serial`. Switching browsers on iPhone will **not** unlock direct USB-C cartridge access.
   - Native iOS apps like Epilogue's **Retrace** communicate with the GB Operator over an OS-mounted USB Ethernet (`CDC-ECM`) interface rather than browser APIs, and Retrace currently focuses on cartridge authentication/collection pricing rather than third-party `.sav` writing.
   - **Recommended iPhone workflow:** Install the web app via **Safari → Share → Add to Home Screen** for a full-screen handheld experience, open your ROM + `.sav` together via **`Open ROM`**, and tap **`Share .sav`** to save a clean hardware-standard `.sav` (`32,768 B` for GB/GBC) to **iCloud Drive → RetroArch → saves**, then click **`Sync from iCloud`** (or **`Write Save to Cart`**) in OpenOperator Desktop (or Epilogue Playback) to flash it onto the physical cartridge.
2. **Android Browser Choice (WebUSB Supported, No Web Serial):**
   - Android Chromium (**Chrome, Edge, Brave**) supports **WebUSB** over USB-C OTG (direct cartridge dump, play, and `.sav` write-back with no computer needed), but does not expose desktop Web Serial. Firefox on Android does not support WebUSB.
3. **Single-Application USB Exclusivity:**
   - Only one process or browser tab can claim the GB Operator at a time. Close **Epilogue Playback**, **OpenOperator Desktop**, and other tabs using the Operator before connecting.
4. **Flashcart ROM Flashing (`ROM_WRITE`) Not in Protocol v1:**
   - Operator SDK protocol v1 exposes ROM dumping, save reading/writing (`SAVE_READ` / `SAVE_WRITE`), hardware RTC, Game Boy Camera, Rumble, and Sensors, but intentionally does **not** expose raw flashcart `ROM_WRITE`. Flashing a new game ROM onto a rewritable flashcart still requires **Epilogue Playback** or **FlashGBX** (helper commands are provided in the **Flasher** tab).
5. **Hardware RTC Writing & Regional Pokémon Gen 2 Clock Patching:**
   - `RTC_WRITE` is blocked on counterfeit/bootleg cartridges to prevent bus corruption; it is supported on genuine MBC3 cartridges and opt-in real-RTC flashcarts (e.g., **BennVenn MBC3000** via *Allow RTC sync on flashcart*).
   - Zero-passcode automatic Pokégear clock patching (`0x2044..0x2047`) currently targets **English** Pokémon Gold, Silver, and Crystal saves; non-English layouts (JP/KOR) use different SRAM offsets and are safely skipped so save data is never corrupted (the manual reset password calculator remains available).
6. **Automated Folder Sync (Desktop vs. Web/Mobile):**
   - Direct background folder sync (`Sync to/from iCloud`, `Sync to/from Pocket SD`) requires native filesystem access in the **Desktop App**. Browser and mobile builds use **`Share .sav`**, **`Export .sav`**, **`Load .sav`**, and **`Choose Local Folder`** instead.

---

## Browser & OS USB Permissions

- **macOS:** Close Epilogue Playback before connecting. No extra drivers needed.
- **Linux:** Add your user to `dialout` for serial access, or add a udev rule for vendor ID `0x16d0` for WebUSB.
- **Windows:** Works out of the box in Chromium with standard WinUSB / CDC serial drivers.

---

## License

MIT — see [LICENSE](LICENSE).
