# হঠাৎ · Hothat — BD 18+ Random Video Chat

Privacy-first, no-signup 1-on-1 random video & text chat built specifically for 18+ users in Bangladesh, powered by **WebRTC (Video, Audio & P2P DataChannel)**, **React + Vite + Tailwind CSS**, and **Cloudflare Workers + SQLite-backed Durable Objects**.

---

## Key Features

- **Zero Login, Zero Recording**: Video, audio, and text chat travel directly peer-to-peer via WebRTC (`DTLS-SRTP` & `RTCDataChannel`). No chat logs or video streams ever touch server storage.
- **Consent-First Camera Gate**: Camera & microphone are never requested until the user confirms **18+ age** and accepts community safety rules.
- **Interest Tag Matching with Instant Fallback**: Pick up to 5 tags (`#adda`, `#cricket`, `#music`, `#campus`, `#tech`, or custom Bangla/English tags). Matchmaker pairs shared interests first and automatically falls back to anyone available within 2.5 seconds.
- **Responsive Mobile & Desktop Layouts**:
  - **Mobile**: Stranger video on top with floating `[আমি]` PiP preview, P2P chat in the middle, `[Stop] [Next] [Block] [Report]` bar at the bottom.
  - **Desktop**: Stacked `Stranger video` + `Amar video` on the left, full-height `Text chat` on the right, and action bar with `Esc` hotkey support below.
- **Multi-Layer User Safety**:
  - Every new match starts **blurred by default** (tap to unblur, 1-click re-blur anytime).
  - Local in-browser AI **NSFW Guard (`nsfwjs` + TensorFlow.js)** periodically inspects incoming frames on-device and re-blurs suspicious video automatically.
  - **Block** & **Categorized Report** (`nudity`, `underage`, `harassment`, `spam`, `bot`) with 45-second anti-evasion grace window and **3-reporter automatic escalating bans** (24h -> 72h -> 7d).
  - **Facebook / Messenger In-App Browser Detector**: Alerts users inside WebViews with a 1-tap **"Chrome-এ খুলুন"** intent link.
  - **Optional IP Relay Shield**: Forces `iceTransportPolicy: "relay"` when Cloudflare TURN is configured so peers cannot see each other's IP address.

---

## Architecture & Folder Structure

```text
Hothat/
├── web/                        # React + Vite + Tailwind frontend (Cloudflare Pages / GitHub Pages)
│   ├── public/ (_headers, favicon.svg)
│   └── src/
│       ├── App.tsx
│       ├── components/         # InAppBrowserBanner, PrivacyModal, ReportModal
│       ├── screens/            # Gate.tsx (18+ & interests), Chat.tsx (Video + DataChannel)
│       ├── hooks/              # useSignaling.ts, useWebRTC.ts
│       └── lib/                # id.ts, inAppBrowser.ts, nsfw.ts, protocol.ts, sanitize.ts
├── worker/                     # Cloudflare Worker + SQLite Durable Object
│   ├── src/
│   │   ├── index.ts            # Edge geofence, Origin/Turnstile auth, /api/session, /api/turn, /ws
│   │   ├── matchmaker.ts       # WebSocket Hibernation DO + serializeAttachment + interest matching
│   │   ├── moderation.ts       # SQLite unique-IP reports, escalating bans, rate limits, 14d purge
│   │   ├── security.ts         # HMAC-SHA256 IP hashing, CSWSH token binding, SDP/frame validation
│   │   └── turn.ts             # Short-TTL Cloudflare Calls TURN credential generator
│   └── wrangler.toml
├── e2e/                        # Playwright multi-browser WebRTC + SQLite DO end-to-end tests
└── .github/                    # CI, CodeQL SAST, Gitleaks secret scan, Dependabot, Pages/CF deploy
```

---

## Local Development & Testing

```bash
# 1. Install workspace dependencies
npm install

# 2. Terminal 1 — Start Cloudflare Worker + SQLite Durable Object locally (:8787)
npm run dev:worker

# 3. Terminal 2 — Start React + Vite frontend (:5173)
npm run dev:web
```

Open `http://localhost:5173` in two browser tabs to test video, audio, blur shield, interest matching, and P2P DataChannel chat locally.

### Run Full Automated Test & Security Suite

```bash
npm run security:audit   # Verify 0 high/critical npm vulnerabilities
npm run typecheck        # Strict TypeScript checks across web & worker
npm run test:unit        # Vitest unit & real SQLite moderation tests
npm run test:e2e         # Playwright multi-tab real WebRTC E2E tests
```

---

## Production Cloudflare Deployment (Free Tier Friendly)

1. **Set Production Secrets on Cloudflare Worker** (never commit secrets to Git):
   ```bash
   cd worker
   npx wrangler secret put IP_HASH_SECRET
   npx wrangler secret put SESSION_SIGNING_SECRET
   npx wrangler secret put TURNSTILE_SECRET_KEY
   npx wrangler secret put CF_TURN_KEY_ID
   npx wrangler secret put CF_TURN_API_TOKEN
   ```
2. **Update `ALLOWED_ORIGINS`** in `worker/wrangler.toml` with your production domain (e.g. `https://hothat.pages.dev`) and deploy:
   ```bash
   npx wrangler deploy
   ```
3. **Recommended Free Cloudflare Dashboard Rules**:
   - **Cloudflare Turnstile**: Free unlimited bot protection widget (`VITE_TURNSTILE_SITE_KEY`).
   - **Cloudflare WAF Free Custom Rule**: Block or Managed-Challenge non-`BD` countries at the zone level in addition to Worker geofencing.
   - **Cloudflare Calls TURN**: First **1,000 GB/month free** (~2,200 relay call-hours at 500 kbps cap).

> **Legal Notice**: Before public launch in Bangladesh, consult qualified legal counsel regarding applicable cyber safety, data protection, and content regulations.
