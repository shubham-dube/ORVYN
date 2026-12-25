# ORVYN for Windows (Tauri 2)

A tray companion: starts with Windows (optional), shows ORVYN notifications as Windows toasts, and stays connected live. No window, no password: it connects through the web app.

- Connect: tray → _Connect to ORVYN…_ opens your browser at `/connect`; approve; the browser hands a one-time code to
  the app on `127.0.0.1` (PKCE, RFC 8252). The refresh token goes to **Windows Credential Manager**.
- Tray menu: status, Open ORVYN, Connect / Disconnect, Send a test notification, Pause notifications for 1 hour
  (urgent ones still come through), Start with Windows, Quit.
- **My day:** which program is in front and whether anyone is there (spec 0021). Keys and clicks are counted, never read.
  Tray → _Track my day on this PC_ switches it off.
- **Toasts** carry the notification's own buttons and a box to reply in; alarms ring; after sleep each missed one comes once.
- **This PC from my phone:** a full terminal from the ORVYN app or the web, end-to-end encrypted (ADR-0019). Off until you
  choose a PIN and switch it on here; a toast and the tray say when someone is in. Log: `terminal-log.txt` beside the
  app's settings. Output and what is typed are never logged.
- **Pilot** (spec 0037): Ctrl+Alt+P or tray → _Pilot_, or My PC → Pilot on the phone and the web. Say or write what this PC
  should do. Simple commands need no AI; for the rest, add an Anthropic, Gemini or OpenRouter key in its Settings (kept in
  Windows Credential Manager, used in that order). It asks before it pays, sends, deletes, installs or changes security.
  Esc stops it; touching the mouse pauses it.
- Sign it out from any device (Settings → Security) and it disconnects immediately.
- Quick add from anywhere: press your shortcut (tray → _Quick add shortcut_: Ctrl+Shift+Space until you pick one,
  or Off), type the way you would anywhere in ORVYN — “call mom tomorrow 6pm”, “pay rent every month on the 1st
  !!!”, “buy milk @Errands” — Enter saves to Today, Esc closes. Same parser and sync as every device; tray →
  _Add to Today…_ does the same without the shortcut.

## Build and run on your PC

Needs Rust (`winget install Rustlang.Rustup`) and the WebView2 runtime (already on Windows 11).

```powershell
pnpm install
pnpm --filter @orvyn/desktop desktop:dev        # against your local API (pnpm dev running)
pnpm --filter @orvyn/desktop desktop:build      # installer: apps/desktop/src-tauri/target/release/bundle/nsis/*.exe
```

CI builds the Windows installer on every push (artifact **orvyn-windows**).

## Tests

```bash
cd apps/desktop/src-tauri
cargo test                                                 # PKCE, loopback, client, socket messages
ORVYN_LIVE_API=http://localhost:4100 cargo test --test live_api   # connect → live notification → remote sign-out
```
