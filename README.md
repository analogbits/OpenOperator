# OpenOperator

An open-source, **offline-first** replacement for Epilogue Playback built on the **Epilogue Operator SDK (`@epilogue/opsdk`)** — **no accounts, no telemetry, no cloud dependencies**.

- **Web App (zero install):** [https://analogbits.github.io/OpenOperator/](https://analogbits.github.io/OpenOperator/)
  - Real GB Operator hardware via **WebUSB / Web Serial** in **Chrome, Edge, Brave, and Arc**
  - **Embedded mGBA (WebAssembly)** powered by COOP/COEP via `coi-serviceworker.js`
  - **Demo / Simulate Mode** works in any browser (including Safari, Firefox, and mobile)
- **Full User Guide:** See [HELP.md](HELP.md) (also built right into the app's **Help** tab).
- **Desktop Apps (macOS / Windows / Linux):**
  - Built automatically by GitHub Actions (**Actions → Build Desktop Apps**):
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
- **Automatic Pokémon Gold / Silver / Crystal (EN) Pokégear Sync:** Automatically patches `wStartDay/Hour/Minute/Second` (`0x2044..0x2047`) and recomputes the 16-bit primary checksum (`0x2D69` for GS, `0x2D0D` for Crystal) so Pokégear matches your laptop clock immediately — **no manual `Down + Select + B` passcode step needed** *(password calculator remains available as a fallback)*.

### ROM-Hack & Flashcart Safety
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
npm test                     # Run all 32 unit tests
npm run build                # Build web bundle (dist/)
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

> **Note on `vendor/opsdk`:** The upstream `@epilogue/opsdk` runtime is excluded via `.gitignore` (check its upstream license before redistributing). Place it at `vendor/opsdk` locally for native Electron USB serial (`openNodeSerial`); WebUSB/Web Serial works directly without it.

---

## Browser & USB Permissions

- **macOS:** Close Epilogue Playback before connecting. No extra drivers needed.
- **Linux:** Add your user to `dialout` for serial access, or add a udev rule for vendor ID `0x16d0` for WebUSB.
- **Windows:** Works out of the box in Chromium with standard WinUSB / CDC serial drivers.

---

## License

MIT — see [LICENSE](LICENSE).
