# Known Limitations

> 2026-12-12: the product moved to the hybrid SHM scope (see `docs/ARCHITECTURE.md`). The table "Current build"
> below describes the mobile scanner as built so far. Planned limitations of the hybrid system:

| # | Planned limitation | Notes |
|---|---|---|
| H-01 | Phone sync runs only while the app is open or resumed. There is no background sync while the app is closed in v1. | WorkManager is a candidate follow-up |
| H-02 | Server-side encryption key lives on the server; it doesn't protect against a compromised server or hosting account | D-21 |
| H-03 | Single workspace per deployment; no sharing with other people | By design (D-19) |
| H-04 | Losing `STORAGE_KEY` makes stored files unrecoverable | Back it up separately |
| H-05 | Hostinger plan limits (Node slots, disk, upload size, persistence) are **unverified** | DEPLOYMENT_GUIDE §2 |
| H-06 | Web app needs a connection; only its pending-upload queue survives offline/reload | Mobile is the offline client |
| H-07 | HEIC images are not accepted by the web uploader | Android converts HEIC to JPEG before upload |
| H-08 | Phone sync (Phases 9–10) is **not yet verified on a physical device** against the live server | Next: install the new APK and run the device checklist |
| H-09 | Only PDFs created on the phone are uploaded; images imported into a scan are processed into the PDF, not uploaded individually | By design |
| H-10 | Editing the same document's title on two devices offline: the second push gets a 409, keeps the server's title and shows a notice (no merge) | D-39 |
| H-11 | Disconnecting removes cloud-only entries from the phone list (files stay on the server) | By design |
| H-12 | Deleted documents are permanently removed from the server after 30 days | Retention job (DATABASE_SCHEMA) |
| H-13 | An upload left unfinished for 7+ days is discarded on the server; the phone then re-uploads the whole file as a new version automatically | Housekeeping |
| H-14 | Version 1.1.0 is signed with the new release key: older debug-signed installs must be uninstalled first (sync documents before uninstalling) | One-time, DEPLOYMENT_GUIDE §5 |
| H-15 | Updates are self-hosted (DEPLOYMENT_GUIDE §8) but not silent: each update needs a tap on Install and Android's confirmation, and the first time "Install unknown apps" must be allowed. Versions before 1.2.0 have no update check and must be updated manually once. | Android doesn't allow silent installs for sideloaded apps |


Items are tagged with the phase expected to resolve them. **Open** items are real, current
limitations of the build; nothing here is hidden behind a fake UI.

## Current build (after Phases 0–1)

| # | Limitation | Status / Plan |
|---|---|---|
| L-01 | ~~Camera capture is not implemented.~~ Implemented in Phase 2 (device verification pending). | Resolved in code |
| L-02 | **Cropping, edge detection UI and perspective correction are not wired into the flow.** The OpenCV engine exists and is tested (Phase 0), but the Crop screen is a placeholder and pages use the full photo. | Phase 3 |
| L-03 | **Enhancement filters are not implemented.** The Enhance screen shows the page and says so; there are no filter controls. Settings has no "default filter" row yet. | Phase 4 |
| L-04 | **No per-page rotation.** | Phase 3/4 |
| L-05 | ~~Imported pages reference picker URIs.~~ Picks are copied into app-private storage and the session is persisted (Phase 2). | Resolved; process-death test pending on device |
| L-06 | ~~No PDF progress or cancel.~~ Real per-page progress + cancel (Phase 5). | Resolved |
| L-07 | ~~No Open or Share.~~ Available on the success screen and in Document detail (Phase 6). | Resolved |
| L-08 | **Filename conflicts are handled by the system save dialog**: the storage provider may append "(1)". My Doc Scanner reports the final name it was given. | Phase 6 (verify across providers) |
| L-09 | ~~No drag reorder.~~ Long-press drag implemented (Phase 5). | Resolved |
| L-10 | ~~No PDF history.~~ In-app library with Documents tab and Home "Recent" (Phase 6). | Resolved |
| L-11 | ~~Stale staged PDFs.~~ Previous staged PDF deleted on rebuild (Phase 5). | Resolved |

## Platform / device

| # | Limitation | Notes |
|---|---|---|
| P-01 | **Only 64-bit devices (arm64-v8a) and x86_64 emulators are supported.** | D-05; keeps OpenCV size down |
| P-02 | **APK size is large because the full OpenCV AAR is bundled.** | Phase 8: evaluate a core+imgproc-only OpenCV build |
| P-03 | **Nothing has been verified on a device yet.** The emulator kept shutting down, and the physical phone is not yet connected over adb. Builds, typecheck, lint and JS unit tests pass. | Needs a physical device connected via adb |
| P-04 | **Portrait only.** | Design decision v1 (DESIGN_SPEC §9) |
| P-05 | **Light theme only** (camera and crop are always dark). | Plan allows dark mode only if consistent; tokens are structured to add it |

## Imaging engine (Phase 0 baseline — to be tuned in Phase 3)

| # | Limitation |
|---|---|
| I-01 | The detector is validated on synthetic scenes: an angled page on a dark surface, white paper on a light table, and a cluttered scene with no document. A real-photo test set (receipts, ID cards, glare, curled paper, multiple documents) is still to be collected and evaluated in Phase 3. |
| I-02 | Curled or folded pages cannot be flattened; perspective correction assumes a planar quadrilateral. This is inherent to the approach. |
| I-03 | Low-confidence detections return `found=false` rather than guessing. The UI must offer manual cropping (Phase 3). |

## Accounts
| # | Limitation | Notes |
|---|---|---|
| A-01 | Password-reset emails need an SMTP mailbox (`SMTP_*` env vars). shmtech.in has no mailbox yet, so until one is configured "Forgot password" tells users to ask the admin, who issues a temporary password. | DEPLOYMENT_GUIDE |
| A-02 | Admins can't see or recover other users' documents (privacy by design); a user who loses access needs the admin to reset their password. | |
| A-03 | Deleting an approved account (and its files) isn't available; disable it instead. | Possible follow-up |
| A-04 | No two-factor authentication. | Possible follow-up |

## PDF tools, signatures, QR (from 1.4.0)
| # | Limitation | Notes |
|---|---|---|
| T-01 | PDF tools and signing re-create pages as images (200 dpi): text in the result isn't selectable and vector content is rasterised. Fine for scans; the app says so before saving. | Offline, no PDF library dependency |
| T-02 | Password-protected PDFs can't be opened by the viewer or tools. | |
| T-03 | Signatures and QR history stay on the phone (not synced). QR history keeps scanned Wi-Fi passwords in app-private storage. | |
| T-04 | ID card layout assumes standard ID-1 cards (85.6 × 54 mm). | |

