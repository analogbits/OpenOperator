# OpenOperator

An open-source, **offline-first** replacement for Epilogue Playback built directly on the official **Epilogue Operator SDK (`@epilogue/opsdk`)** — **no accounts, no telemetry, no cloud dependencies**.

> **Offline guarantee:** OpenOperator ships with a strict Content-Security-Policy (`default-src 'self'; connect-src 'self'`) and vendors `@epilogue/opsdk` locally under `vendor/opsdk`. Zero external network requests occur at runtime.

---

## Architecture: WebUSB Static App vs. Tauri Desktop App

| Dimension | WebUSB + Vite/React/TS *(this repo)* | Tauri / Electron + `openNodeSerial` |
| --- | --- | --- |
| **USB Access** | WebUSB (`Operator.requestUsbDevice()`) or Web Serial (`Operator.requestPort()`) in Chromium browsers (Chrome, Edge, Brave, Arc) | Native USB serial via `@epilogue/opsdk/node` (`openNodeSerial`) |
| **Filesystem** | File System Access API (`showDirectoryPicker`) + IndexedDB fallback | Unrestricted native filesystem & auto-watching emulator `.sav` files |
| **Emulator Launch** | Exports matching `<title>.<ext>` + `<title>.sav` pair for mGBA / SameBoy | Can spawn mGBA / libretro core directly as a child process |
| **Browser Prompt** | One-time USB permission prompt per device | Zero prompts |
| **Build Footprint** | Lightweight static bundle (`dist/`), runs on macOS Apple Silicon, Windows, Linux | Requires Rust/Cargo toolchain (Tauri) or Electron runtime |

**Why this repo starts with WebUSB:**  
Our hardware wrapper ([OpenOperatorClient.ts](src/lib/operator/OpenOperatorClient.ts)) is transport-agnostic and accepts any `OperatorLike` instance. Moving to **Tauri/Electron** later requires **zero changes** to the safety layer, header parser, or React UI — simply pass `await openNodeSerial()` from `@epilogue/opsdk/node` into `OpenOperatorClient.fromOperator(...)`.

---

## Project Structure

```text
OpenOperator/
├── vendor/opsdk/                        # Vendored @epilogue/opsdk v0.3.0 (from epilogue-co/operator-sdk-js)
├── src/
│   ├── lib/
│   │   ├── operator/
│   │   │   ├── OpenOperatorClient.ts    # Safe @epilogue/opsdk lifecycle wrapper
│   │   │   ├── romHeader.ts             # GB / GBC / GBA header parser (title, code, RTC, camera, sizes)
│   │   │   ├── saveVault.ts             # Versioned backups (File System Access API + IndexedDB)
│   │   │   ├── camera.ts                # Pocket Camera 30-slot decoder & crisp PNG upscaler
│   │   │   ├── mockOperator.ts          # Offline simulated GB Operator for testing without hardware
│   │   │   ├── __tests__/wrapper.test.ts# Safety lifecycle unit tests
│   │   │   └── index.ts
│   │   └── playSync/
│   │       └── playSync.ts              # Local emulator Play & Sync pairing helpers
│   ├── components/
│   │   ├── ConnectionBar.tsx
│   │   ├── CartridgeInspector.tsx
│   │   ├── SaveManager.tsx
│   │   ├── PlaySyncPanel.tsx
│   │   ├── CameraPanel.tsx
│   │   └── ActivityLog.tsx
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
├── index.html                           # Strict offline-only CSP
├── vite.config.ts
└── package.json
```

---

## Hardware & Protocol Safety Guarantees

Implemented in [OpenOperatorClient.ts](src/lib/operator/OpenOperatorClient.ts):

1. **Handshake & Capability Check:** Always calls `ping()` and `info()`, validates `protocolVersion === PROTOCOL_VERSION` (`1`), and checks `info.has(op)` before every command.
2. **Header Verification:** Calls `cartStatus()` and checks `headerValid` before any ROM/save read or write.
3. **Strict Session Lifecycle:** Wraps every write, RTC, camera, and rumble command (plus full ROM dumps) inside `sessionBegin()` / `sessionEnd()` with cleanup in `finally`.
4. **Cartridge Identity Check:** Re-verifies `sameCartridge(expected, current)` both before and inside the write session before flashing a `.sav`.
5. **Mandatory Pre-Write Backup:** `safeWriteSave()` reads the current cartridge save and requires `onBeforeWriteBackup()` to finish persisting a timestamped backup *before* calling `writeSave()`. If the backup fails, the write is aborted untouched.
6. **Zero Auto-Retry on State-Changing Commands:** `SAVE_WRITE`, `RTC_WRITE`, camera, and rumble commands are executed once and never automatically retried.
7. **CRC-32 Verification:** Compares local CRC-32 against the device's `romCrc32()` / `saveCrc32()` when supported.

---

## Install & Run Offline

### Standalone Desktop App (Recommended — closest to Playback)
Includes **embedded mGBA (WebAssembly)** for playing GB/GBC/GBA cartridges directly inside the window, **auto-connect** via `@epilogue/opsdk/node` (`openNodeSerial`) with zero browser prompts, and a native vault folder at `~/Documents/OpenOperator/`.

```bash
npm install
npm run electron:start     # Build and launch standalone desktop window
npm run electron:build     # Package release/mac-arm64/OpenOperator.app
```

### Web App (Development)
- **Node.js 20+** (Apple Silicon native supported)
- **Chromium browser** (Chrome, Edge, Brave, Arc) for WebUSB / Web Serial & File System Access API
- **GB Operator firmware 10.1.0+** (required for `@epilogue/opsdk` protocol commands)

```bash
npm install
npm run dev
```
Open `http://127.0.0.1:5173` in Chrome/Edge/Brave.  
No hardware plugged in? Select a preset next to **Simulate** to test every workflow offline (Inspector, Play In App, ROM/Save dump, Save Manager backups, Play & Sync, and Pocket Camera gallery).

### Offline Production Build
```bash
npm run build
npm run preview
```
Or serve `dist/` with any local static server bound to `127.0.0.1` / `localhost` (WebUSB requires `https:` or `localhost`).

### Run Safety Wrapper Tests
```bash
npm run test:wrapper
```

---

## USB Permissions (macOS, Linux, Windows)

### macOS (Apple Silicon & Intel)
- No extra driver needed for WebUSB or Web Serial.
- Close **Epilogue Playback** before connecting — only one process can claim the USB interface at a time.

### Linux
For **Web Serial** / Node serial (`openNodeSerial`), add your user to the `dialout` group and re-login:
```bash
sudo usermod -aG dialout "$USER"
```
For **WebUSB** without root, add a udev rule (Vendor ID `0x16d0` for Epilogue Operators):
```bash
echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="16d0", MODE="0666"' | sudo tee /etc/udev/rules.d/99-epilogue-operator.rules
sudo udevadm control --reload-rules && sudo udevadm trigger
```

### Windows
- WebUSB / Web Serial work out of the box in Chromium if the Epilogue device uses the standard WinUSB / CDC serial driver.
- For Node serial via `openNodeSerial`, install the optional `serialport` peer dependency.

---

## Known Edge Cases

- **Unplugging mid-write:** Flash saves erase before programming and can take up to **120 seconds**. If power or USB is lost mid-write, the cartridge save may be incomplete. OpenOperator **never auto-retries** writes and stores a timestamped pre-write backup before every write so you can re-seat the cartridge and restore safely.
- **Session idle timeout (~30s):** The GB Operator automatically ends an idle cartridge session after `info.sessionIdleTimeoutS` seconds (typically 30s). If a command returns `NO_SESSION`, refresh cartridge status and retry the operation cleanly.
- **Empty or non-standard save sizes:** Games without battery/flash save report `saveSize = 0` — backup and restore buttons are automatically disabled. Saves smaller than 512 bytes (such as MBC7 / TAMA5) are safely read and trimmed by `@epilogue/opsdk`.
- **Dirty cartridge contacts:** If `headerValid` is `false` or CRC-32 mismatches occur, power off/unplug, clean the gold contacts with isopropyl alcohol, re-seat firmly, and click **Refresh**.
- **Pocket Camera photos:** Standard Game Boy Camera `.sav` files are 128 KiB with 30 photo slots (128×112, 4 shades). Use the **Show deleted slots** toggle to recover soft-deleted photos whose image data is still intact in SRAM.

---

## License

MIT (see your repository license). `@epilogue/opsdk` is vendored under its upstream license in `vendor/opsdk/LICENSE`.
