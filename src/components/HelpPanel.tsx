import { AlertTriangle, BookOpen, Cpu, Gamepad2, HardDrive, ShieldCheck, Smartphone, Wrench } from 'lucide-react';

export function HelpPanel() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <section className="card">
        <div className="card-header">
          <div className="row">
            <h2 className="card-title">
              <BookOpen size={16} style={{ color: 'var(--accent)' }} />
              OpenOperator User Guide
            </h2>
            <span className="badge ok">Offline Help</span>
          </div>
        </div>
        <p className="muted" style={{ margin: 0, lineHeight: 1.6, fontSize: '0.88rem' }}>
          OpenOperator is an offline-first companion for the <strong>Epilogue GB Operator</strong>{' '}
          and embedded <strong>mGBA</strong>. You can use it with real cartridges, play local ROM
          files with no hardware connected, or test everything in <strong>Simulate</strong> mode.
        </p>
      </section>

      <section className="card">
        <div className="card-header">
          <div className="row">
            <h2 className="card-title">
              <AlertTriangle size={16} style={{ color: 'var(--warn, #fbbf24)' }} />
              Platform Support, Known Limitations &amp; Current Gaps
            </h2>
          </div>
        </div>
        <div className="setting-group">
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">1. iOS / iPadOS Browser Sandbox (No Direct USB-C Cart Access)</span>
              <span className="setting-desc">
                No browser on iPhone or iPad (including Chrome, Edge, Brave, or Firefox) can read or
                write a plugged-in GB Operator directly due to Apple&apos;s OS-wide WebKit mandate.
                Direct mobile-to-cartridge USB-C requires either <strong>Android (Chrome / Edge / Brave via WebUSB)</strong>{' '}
                or syncing your exported <code className="mono">.sav</code> via iCloud Drive / Files
                to a Mac or PC.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">2. Desktop Safari &amp; Firefox (Local Play Only, No WebUSB / Web Serial)</span>
              <span className="setting-desc">
                Safari and Firefox on macOS/Windows/Linux do not implement WebUSB or Web Serial. Use{' '}
                <strong>Chrome, Edge, Brave, or Arc</strong> in the browser, or run the standalone{' '}
                <strong>OpenOperator Desktop App</strong>.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">3. Single-App Exclusive USB Access</span>
              <span className="setting-desc">
                Only one app or browser tab can claim the GB Operator at a time. Close{' '}
                <strong>Epilogue Playback</strong>, <strong>OpenOperator Desktop</strong>, or other
                open tabs before connecting.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">4. Flashcart ROM Flashing (ROM Writing Not in Protocol v1)</span>
              <span className="setting-desc">
                The Operator SDK protocol v1 supports reading ROMs, reading/writing cartridge saves (
                <code className="mono">.sav</code>), RTC, Pocket Camera, Rumble, and Sensors, but
                intentionally omits raw flashcart <code className="mono">ROM_WRITE</code>. To flash a
                new game ROM onto a rewritable flashcart, use <strong>Epilogue Playback</strong> or{' '}
                <strong>FlashGBX</strong> (see the <strong>Flasher</strong> tab).
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">5. Reproduction RTC Writes &amp; Regional Gen 2 Clock Patching</span>
              <span className="setting-desc">
                Hardware <code className="mono">RTC_WRITE</code> is blocked on counterfeit/bootleg
                carts (supported on OEM MBC3 carts and opt-in real-RTC flashcarts like BennVenn
                MBC3000). Automatic zero-passcode Pokégear clock patching supports{' '}
                <strong>English</strong> Pokémon Gold, Silver, and Crystal; non-English regional
                save layouts (JP/KOR) are safely skipped so SRAM is never corrupted.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">6. Automated Background Folder Sync (Desktop Only)</span>
              <span className="setting-desc">
                One-click <strong>Sync to/from iCloud</strong> and <strong>Sync to/from Pocket SD</strong>{' '}
                require native filesystem access in the <strong>Desktop App</strong>. Web and mobile
                sessions use <strong>Share .sav / Export .sav / Load .sav</strong> instead.
              </span>
            </div>
          </div>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <HardDrive size={16} style={{ color: 'var(--accent)' }} />
              Getting Started
            </h2>
          </div>
          <div className="setting-group">
            <div className="setting-row">
              <div className="setting-meta">
                <span className="setting-label">1. Real GB Operator</span>
                <span className="setting-desc">
                  Desktop connects automatically via USB serial (close Epilogue Playback first). In a
                  browser, use <strong>Chrome / Edge / Brave</strong> and click{' '}
                  <strong>WebUSB</strong> or <strong>Web Serial</strong>.
                </span>
              </div>
            </div>
            <div className="setting-row">
              <div className="setting-meta">
                <span className="setting-label">2. Local ROMs (No Cart Needed)</span>
                <span className="setting-desc">
                  Open <strong>Play In App (mGBA) → Open ROM</strong> and pick any{' '}
                  <code className="mono">.gb</code>, <code className="mono">.gbc</code>, or{' '}
                  <code className="mono">.gba</code> file from your computer.
                </span>
              </div>
            </div>
            <div className="setting-row">
              <div className="setting-meta">
                <span className="setting-label">3. Demo / Simulate Mode</span>
                <span className="setting-desc">
                  Pick a preset next to <strong>Simulate</strong> in the top bar to test every tab
                  offline without hardware.
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Gamepad2 size={16} style={{ color: 'var(--accent)' }} />
              Controls (mGBA Player)
            </h2>
          </div>
          <div className="setting-group">
            <div className="setting-row">
              <span className="setting-label">D-Pad</span>
              <span className="mono muted">Arrow Keys / Left Stick</span>
            </div>
            <div className="setting-row">
              <span className="setting-label">A / B Buttons</span>
              <span className="mono muted">X / Z</span>
            </div>
            <div className="setting-row">
              <span className="setting-label">Start / Select</span>
              <span className="mono muted">Enter / Backspace</span>
            </div>
            <div className="setting-row">
              <span className="setting-label">L / R Triggers</span>
              <span className="mono muted">A / S (or LB / RB)</span>
            </div>
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <ShieldCheck size={16} style={{ color: 'var(--accent)' }} />
            Save &amp; Safety Settings
          </h2>
        </div>
        <div className="setting-group">
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">Standard-Size .sav Files (Default)</span>
              <span className="setting-desc">
                <strong>RTC data in save file</strong> stays <strong>Off</strong> so saves stay
                strictly standard size (e.g., <code className="mono">32,768 B</code> for GBC) for
                real hardware, Analogue Pocket, and other emulators. Desktop stores a separate{' '}
                <code className="mono">48 B .local.rtc</code> sidecar for RetroArch/iCloud sync.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">Multi-Read &amp; Post-Write Verification</span>
              <span className="setting-desc">
                Keep <strong>Verify Save is Read Properly</strong> and{' '}
                <strong>Verify Save After Writing Process</strong> enabled. Every write takes a
                mandatory pre-write backup first, writes once, and never auto-retries on error.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">Dead-Battery Mode</span>
              <span className="setting-desc">
                Leave <strong>Off</strong> for carts with working batteries so OpenOperator always
                boots from the live cartridge save and RTC. Turn <strong>On</strong> only when a
                cart&apos;s coin-cell battery is dead.
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Smartphone size={16} style={{ color: 'var(--accent)' }} />
            Mobile Handheld Play &amp; Writing Saves Back to Cartridge
          </h2>
        </div>
        <div className="setting-group">
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">Handheld Layout (Screen Top, Controls Bottom)</span>
              <span className="setting-desc">
                Launching a game on mobile automatically enters the full-screen handheld layout:
                crisp screen pinned at the top, save-state/cart-sync bar in the middle, and a
                thumb-slide cross D-Pad + thumb-roll B/A cluster pinned at the bottom (rotates to
                left/right controls in landscape). Tap <strong>Exit</strong> anytime to return to
                tabs without stopping your game.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">Android + Epilogue GB Operator (Direct USB-C Write-Back)</span>
              <span className="setting-desc">
                Plug your GB Operator directly into your Android phone/tablet via USB-C and open
                OpenOperator in <strong>Chrome / Edge / Brave</strong>. Tap{' '}
                <strong>Connect (WebUSB)</strong> (or <strong>Link Reader</strong> right inside the
                handheld bar), then tap <strong>Write to Cart</strong> to flash your live{' '}
                <code className="mono">.sav</code> straight onto the physical cartridge.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">iPhone / iPad (Why Other iOS Browsers Can&apos;t Access USB-C)</span>
              <span className="setting-desc">
                Apple forces <strong>every</strong> browser on iOS/iPadOS (Safari, Chrome, Edge,
                Brave, Firefox) to run on WebKit, which strips out WebUSB and Web Serial — so
                switching browsers on iPhone cannot unlock direct USB-C cartridge read/write.
                (Native apps like Epilogue&apos;s <strong>Retrace</strong> use an iOS USB Ethernet{' '}
                <code className="mono">CDC-ECM</code> interface for authenticity/pricing checks, not
                browser APIs or third-party <code className="mono">.sav</code> flashing.) On iPhone,
                use <strong>Safari → Share → Add to Home Screen</strong>, tap{' '}
                <strong>Open ROM</strong> (pick ROM + <code className="mono">.sav</code> together),
                and tap <strong>Share .sav</strong> to save a clean{' '}
                <code className="mono">32,768 B .sav</code> to{' '}
                <strong>iCloud Drive → RetroArch → saves</strong>, then click{' '}
                <strong>Sync from iCloud</strong> or <strong>Write Save to Cart</strong> on Mac/PC/Android.
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <div className="row">
            <h2 className="card-title">
              <AlertTriangle size={16} style={{ color: 'var(--warn, #fbbf24)' }} />
              Platform Support, Known Limitations &amp; Current Gaps
            </h2>
          </div>
        </div>
        <div className="setting-group">
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">1. iOS / iPadOS Browser Sandbox (No Direct USB-C Cart Access)</span>
              <span className="setting-desc">
                No browser on iPhone or iPad (including Chrome, Edge, Brave, or Firefox) can read or
                write a plugged-in GB Operator directly due to Apple&apos;s OS-wide WebKit mandate.
                Direct mobile-to-cartridge USB-C requires either <strong>Android (Chrome / Edge / Brave via WebUSB)</strong>{' '}
                or syncing your exported <code className="mono">.sav</code> via iCloud Drive / Files
                to a Mac or PC.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">2. Desktop Safari &amp; Firefox (Local Play Only, No WebUSB / Web Serial)</span>
              <span className="setting-desc">
                Safari and Firefox on macOS/Windows/Linux do not implement WebUSB or Web Serial. Use{' '}
                <strong>Chrome, Edge, Brave, or Arc</strong> in the browser, or run the standalone{' '}
                <strong>OpenOperator Desktop App</strong>.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">3. Single-App Exclusive USB Access</span>
              <span className="setting-desc">
                Only one app or browser tab can claim the GB Operator at a time. Close{' '}
                <strong>Epilogue Playback</strong>, <strong>OpenOperator Desktop</strong>, or other
                open tabs before connecting.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">4. Flashcart ROM Flashing (ROM Writing Not in Protocol v1)</span>
              <span className="setting-desc">
                The Operator SDK protocol v1 supports reading ROMs, reading/writing cartridge saves (
                <code className="mono">.sav</code>), RTC, Pocket Camera, Rumble, and Sensors, but
                intentionally omits raw flashcart <code className="mono">ROM_WRITE</code>. To flash a
                new game ROM onto a rewritable flashcart, use <strong>Epilogue Playback</strong> or{' '}
                <strong>FlashGBX</strong> (see the <strong>Flasher</strong> tab).
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">5. Reproduction RTC Writes &amp; Regional Gen 2 Clock Patching</span>
              <span className="setting-desc">
                Hardware <code className="mono">RTC_WRITE</code> is blocked on counterfeit/bootleg
                carts (supported on OEM MBC3 carts and opt-in real-RTC flashcarts like BennVenn
                MBC3000). Automatic zero-passcode Pokégear clock patching supports{' '}
                <strong>English</strong> Pokémon Gold, Silver, and Crystal; non-English regional
                save layouts (JP/KOR) are safely skipped so SRAM is never corrupted.
              </span>
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">6. Automated Background Folder Sync (Desktop Only)</span>
              <span className="setting-desc">
                One-click <strong>Sync to/from iCloud</strong> and <strong>Sync to/from Pocket SD</strong>{' '}
                require native filesystem access in the <strong>Desktop App</strong>. Web and mobile
                sessions use <strong>Share .sav / Export .sav / Load .sav</strong> instead.
              </span>
            </div>
          </div>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Cpu size={16} style={{ color: 'var(--accent)' }} />
              RTC &amp; Pokémon Gen 2 Clock Sync
            </h2>
          </div>
          <div className="setting-group">
            <div className="setting-row">
              <div className="setting-meta">
                <span className="setting-label">Sync Hardware RTC to System Time</span>
                <span className="setting-desc">
                  In <strong>Peripherals</strong>, click <strong>1. Read RTC</strong>, then{' '}
                  <strong>Sync Hardware RTC to System Time</strong>. On real MBC3 flashcarts (e.g.,{' '}
                  <strong>BennVenn MBC3000</strong>), tick{' '}
                  <strong>Allow RTC sync on flashcart</strong> first.
                </span>
              </div>
            </div>
            <div className="setting-row">
              <div className="setting-meta">
                <span className="setting-label">Automatic Gold / Silver / Crystal Pokégear</span>
                <span className="setting-desc">
                  Automatically updates <code className="mono">wStartDay/Hour/Min/Sec</code> (
                  <code className="mono">0x2044..0x2047</code>) and the 16-bit save checksum — no
                  manual <code className="mono">Down + Select + B</code> passcode needed.
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Wrench size={16} style={{ color: 'var(--accent)' }} />
              Troubleshooting
            </h2>
          </div>
          <div className="setting-group">
            <div className="setting-row">
              <div className="setting-meta">
                <span className="setting-label">ROM CRC Mismatch in Diagnostics</span>
                <span className="setting-desc">
                  Diagnostics automatically refreshes the cart and runs a 2-pass bank diff. A
                  Pass 1 glitch where Pass 2 matches is harmless; repeated diffs mean dirty pins
                  (clean with 90%+ isopropyl alcohol and re-seat).
                </span>
              </div>
            </div>
            <div className="setting-row">
              <div className="setting-meta">
                <span className="setting-label">Custom / Hack Carts &amp; Stale Cache</span>
                <span className="setting-desc">
                  Use <strong>Force Re-dump</strong> or <strong>Clear Cache</strong> in Inspector if
                  switching ROM hacks that share the same header title/code.
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
