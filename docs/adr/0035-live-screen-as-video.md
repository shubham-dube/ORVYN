# ADR-0035: The live screen comes as video, straight from the PC

- Status: Accepted (the founder approved the plan, 2026-12-25; details left to Claude)
- Date: 2026-12-28
- Related: spec 0038 step 2; extends ADR-0019 and spec 0021

## Context

The live screen of spec 0021 is a row of JPEG pictures through ORVYN's server: a few a second, each a round trip late.
Watching Pilot work, and reaching in, needs a smooth picture and an instant hand.

## Decision

- **WebRTC, from the PC to the phone or browser directly.** H.264, made by the graphics card, or by Windows when the card
  can't. The card hands over the screen (DXGI) and scales it (D3D11), so the processor does little.
- **Set up inside the sealed session** (ADR-0019). The offer and the answer, with their certificate fingerprints, travel
  only there, after the PIN. The server can't read them, so it can't put itself in between.
- **Taps go the same way,** over a data channel, by the same rules as before: they pause Pilot and are logged.
- **`str0m`** does WebRTC on the PC: Rust, no threads of its own, its own tested cryptography. Browsers have WebRTC;
  the phone app gets `flutter_webrtc`.
- **One STUN server** (`stun.cloudflare.com`) tells each side its address on the internet. It learns that address and
  nothing else.
- **The old pictures stay** as the start and the fallback. They show at once, and stop when the video is there. When there
  is no straight way in 10 s, or it breaks, they go on. The video is not tried again until the next session.

## Consequences

- Some mobile networks and office firewalls allow no straight way. There the pictures stay until ORVYN has a relay
  (TURN). A relay would carry only what it can't read, but costs money for each hour watched, so it waits for a need.
- The phone app grows by the WebRTC library.
- The PC opens UDP ports while someone watches, and only then. Nothing answers on them without the session's keys.
- Only the main screen is shown as video. The pictures show all screens.
- The sign-in screen can't be captured. The video waits up to ten minutes and goes on when it is gone.
