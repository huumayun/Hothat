# Security Policy — Hothat (হঠাৎ)

## Free Security Architecture Included

Hothat implements defense-in-depth across the browser, WebRTC transport, Cloudflare Edge/Durable Objects, and GitHub CI/CD using **100% free-tier** security tools:

1. **Zero-PII IP Hashing (`HMAC-SHA256`) & Auto-Purge**:
   - Raw IP addresses are never written to SQLite, logs, or sent to peers.
   - `ModerationStore` runs scheduled Durable Object alarms every 12 hours to purge reports and expired ban history older than 14 days (configurable 7–30 days).
2. **Stateless Origin- & IP-Bound Session Tokens (Anti-CSWSH)**:
   - `/api/session` verifies 18+ consent + Cloudflare Turnstile before issuing an HMAC-SHA256 token bound to both `ipHash` and `Origin`, verified in constant time on `/ws` and `/api/turn`.
   - Strict `Origin` allowlist blocks Cross-Site WebSocket Hijacking (CSWSH).
3. **Bangladesh Geofence (`CF-IPCountry === "BD"`)**:
   - Enforced at the Worker edge in production (`ENFORCE_BD_ONLY=true`), trusting only Cloudflare's `CF-Connecting-IP` (never spoofable `X-Forwarded-For`).
4. **TURN Quota & Signaling Flood Protection**:
   - Short-lived TURN credentials (`TTL <= 600s`) issued exclusively to authenticated, non-banned sessions under a strict SQLite sliding-window rate limit (`15 req / 10 min`).
   - Per-IP concurrent WebSocket connection limit (`MAX_CONNECTIONS_PER_IP = 4`), max `16 KB` frame limit, SDP `v=0` header validation, prototype-pollution key rejection, and `join`/`next` rate limiting.
5. **Anti-Evasion Moderation & Escalating Auto-Bans**:
   - 45-second `lastPartner` server grace window prevents abusers from evading reports by closing their tab right before the victim clicks **Report**.
   - Unique-IP deduplication (`UNIQUE(target_ip_hash, reporter_ip_hash)`) prevents single-user report spam while auto-banning offenders reported by 3 distinct networks (24h -> 72h -> 7d escalating bans) and immediately kicking active sockets.
6. **Client-Side Visual & DataChannel Safety**:
   - Camera and microphone stay completely off until 18+ & community rules are accepted.
   - New matches start **blurred by default** (tap to reveal) + local on-device `nsfwjs` frame scanning auto-reblurs suspicious video frames without sending video to any server.
   - Optional **Hide My IP (TURN Relay Mode)** forces `iceTransportPolicy: 'relay'` when TURN is enabled so peers cannot see each other's public IP in ICE candidates.
   - P2P DataChannel messages are length-capped, control-char stripped, rate-limited, and rendered strictly as escaped text nodes (zero XSS surface).
   - Hardened HTTP headers (`Content-Security-Policy`, `Permissions-Policy`, `X-Frame-Options: DENY`, `Strict-Transport-Security`, `Referrer-Policy: no-referrer`).
7. **GitHub DevSecOps (100% Free)**:
   - **CodeQL SAST** (`.github/workflows/codeql.yml`)
   - **Gitleaks Secret Scanning + PR Dependency Review** (`.github/workflows/secret-scan.yml`)
   - **Dependabot** weekly security updates (`.github/dependabot.yml`)
   - **`npm audit --audit-level=high`** gate in CI (`.github/workflows/ci.yml`)

## Reporting a Vulnerability

Please report security issues privately via GitHub's **Report a vulnerability** tab (Private Vulnerability Reporting) or email `safety@hothat.bd`. Do not open public issues for undisclosed vulnerabilities.
