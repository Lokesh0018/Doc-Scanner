# Security Notes (draft for review)

## Threat model
| Asset | Threats considered |
|---|---|
| Documents (PDF and images) | A stranger who knows the URL, a lost or stolen phone, a leaked backup or storage dump, a malicious upload, enumeration of document IDs |
| Device tokens | Theft from the device, interception, reuse after revocation, brute force |
| Pairing codes | Guessing, shoulder-surfing, replay |

Out of scope (residual risk, accepted for a single-owner personal deployment):
- An attacker who controls the running Hostinger server or account. They can read the env keys and therefore decrypt files.
- A compromised paired device. It holds full workspace access until it is revoked.

## Controls
**Identity without accounts**
- One workspace per deployment. Bootstrap requires a 32-byte random **setup key**, which you generate and store as `SETUP_KEY_HASH` (SHA-256) in env. The key is compared in constant time and works only until the workspace exists.
- Device tokens are 256-bit random values from the CSPRNG, base64url-encoded. The server stores only their SHA-256. Hashing high-entropy tokens with SHA-256 is enough; a slow KDF is unnecessary because tokens can't be guessed.
- Revocation takes effect on the next request, since there's no token caching. The last active device can't be revoked.

**Pairing**
- Sessions expire after 5 minutes and are single-use. Consumption runs in a transaction with a row lock.
- The QR code carries a 128-bit secret. The short code is 8 Crockford-base32 characters (40 bits) with ambiguous characters removed.
- Lockouts: 5 failed attempts per session, 10 exchange attempts per IP per 15 minutes, at most 3 live sessions.
- Every pairing and revocation is written to `audit_events` and shown in the Devices screen, so you can spot devices you don't recognise.

**Transport & web**
- HTTPS only: HSTS is on, and the app refuses to start in production without `TRUST_PROXY` and an https `PUBLIC_URL`.
- The web token lives in an `HttpOnly; Secure; SameSite=Strict` cookie that JavaScript can't read. Requests that change state also need `X-SHM-Client` and an `Origin` matching `PUBLIC_URL`, as CSRF defence in depth.
- helmet sets a CSP: `default-src 'self'`, no inline scripts, `frame-ancestors 'none'`, plus `object-src blob:` for the PDF preview.
- Android pairing QR codes are accepted only with an `https://` server URL; the device token is sent only to the paired server and never placed in URLs. The phone renders cloud thumbnails with an `Authorization` header (not a token query string).
- Android has no cleartext traffic in release (`usesCleartextTraffic=false`, network security config). The token is encrypted with an AES-GCM key held in the **Android Keystore** and never logged.

**Authorization**
- Every query is scoped by `workspace_id` from the authenticated device; there is no client-supplied workspace ID. Unknown or foreign IDs return 404.

**Uploads**
- Type allow-list checked against magic bytes, not just `Content-Type`.
- Size limit enforced before acceptance and while streaming.
- SHA-256 verified.
- Files are never executed or served from a public path. Stored names are random UUIDs, and user titles never become file paths.
- Download responses set `Content-Disposition` and `X-Content-Type-Options: nosniff`.

**Storage at rest**
- Files are encrypted with AES-256-GCM in 64 KB chunks: a random per-file base nonce plus the chunk counter, and a 16-byte tag per chunk, so truncation and reordering are detected. The key comes from env `STORAGE_KEY` (32 bytes). Rotating the key needs a re-encryption script, documented in DEPLOYMENT_GUIDE.
- Hostinger account backups therefore contain only ciphertext. `STORAGE_KEY` must be backed up separately (password manager). **If that key is lost, the files are lost.**

**Logging & privacy**
- Logs contain request ID, route template, status, duration and device-ID prefix only. They never contain titles, file names, tokens, codes or IPs; for abuse correlation the audit log stores `HMAC(IP, AUDIT_SALT)` instead.
- No analytics or third-party calls. The web app loads no CDN assets; fonts and libraries are bundled.

**Input validation & DB**
- Every request body and query is parsed with zod schemas from `/shared`. SQL is always parameterised with mysql2 placeholders.

## Verification plan (Phases 7, 9, 11)
These tests run automatically:
- Revoked token → 401.
- Expired or consumed pairing code → 410.
- Brute-force short code → 429 after the threshold.
- Cross-workspace IDs → 404. This needs a second workspace, possible only in tests via a test-only factory.
- Checksum mismatch → 422 and nothing committed.
- Truncated upload → nothing committed and the local file kept.
- Path traversal in titles → harmless.
- Web CSRF without the custom header or with a wrong Origin → 403.
- Encrypted file on disk ≠ plaintext.
- Tampered ciphertext → download fails, and no plaintext is leaked.
