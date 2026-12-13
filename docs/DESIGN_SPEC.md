# SHM My Doc Scanner — UI/UX Design Specification v2

Status: **v2 draft for review** (2026-12-12). It replaces v1, the offline-only design under the working title
"Folio". The scanner-flow layouts from v1 carry over (§8.2–8.9); colour, navigation, the library, sync and
pairing, and the whole web app are new.
Brand source: `/logo.png` (SHM Technologies). Token implementation: `src/theme` (mobile), `web/src/theme` (web).

---

## 1. Design direction — "Quiet navy instrument"

A precise, calm productivity tool in SHM colours. Navy gives the frame and authority (web sidebar, camera
chrome). The brand blue marks **the one primary action** and the active state. Everything else is white
paper on a cool, very light blue-grey canvas. Documents are always the brightest, largest objects.

Principles
1. **Document first.** Previews dominate; chrome recedes.
2. **One blue action per view.** The primary button is blue; everything else is secondary or ghost.
3. **Status you can trust.** Sync state is always visible, always exact, and never optimistic: "Synced" appears only after the server confirms.
4. **Flat, hairline-separated surfaces.** Shadows only for things that float: sheets, menus, dialogs, a dragged page.
5. **Same language, native shape.** Web and Android share tokens, type scale, icon style and copy, but each follows its platform's ergonomics: sidebar plus hover states on the web, a bottom bar and thumb reach on Android.
6. **Private by construction.** No account language. Devices, not users. Copy says "your workspace" and "paired devices".

Avoid: gradients (the logo's gradient stays in the logo), stacks of floating cards, oversized hero areas,
pill buttons, colourful category icons, skeleton shimmer, fake progress, and any AI, OCR or upsell language.

---

## 2. Colour tokens

All text and background pairs are AA-verified, enforced by `__tests__/theme.contrast.test.ts`.

### 2.1 Brand
| Token | HEX | Use |
|---|---|---|
| `navy` | `#071A35` | Web sidebar, brand mark area, dark headings on marketing-free surfaces |
| `blue` (accent) | `#087DBB` | Primary buttons, active tab/nav, focus ring, selected state (white text 4.51:1) |
| `bluePressed` | `#066A9F` | Pressed/hover primary |
| `blueText` | `#0670A8` | Blue **text** on light surfaces: links, selected chip labels (≥ 4.78:1) |
| `blueSoft` | `#E7F3FA` | Selected row/chip background, info banner |
| `blueBright` | `#1499D5` | **Graphics only on light surfaces** (progress fill, focus glow, icons ≥ 24px). On navy it may be text (5.4:1). Never body text on white: it is only 3.2:1. |

### 2.2 Neutrals (light UI)
| Token | HEX | Use |
|---|---|---|
| `canvas` | `#F5F8FC` | App/page background |
| `surface` | `#FFFFFF` | Panels, rows, inputs, sheets, page mats |
| `surfaceSunken` | `#F1F5FA` | Segmented tracks, table header, pressed rows, dropzone |
| `border` | `#E4E9F0` | Hairlines, panel outlines |
| `borderStrong` | `#CDD5DF` | Inputs, secondary buttons |
| `textPrimary` | `#101828` | Headings, body (16.7:1 on canvas) |
| `textSecondary` | `#667085` | Supporting text, metadata (4.67:1 on canvas, 4.54:1 on sunken) |
| `textDisabled` | `#98A2B3` | Disabled only |

### 2.3 Semantic
| Token | Fg / Soft bg | Use |
|---|---|---|
| `success` | `#157347` / `#E8F5EE` | Synced, saved |
| `warning` | `#9A5B00` / `#FDF3E3` | Waiting for network, low-confidence crop |
| `danger` | `#B42318` / `#FDECEA` | Failed, delete, revoke |

### 2.4 Immersive (camera, crop, full-screen viewer)
| Token | HEX | Use |
|---|---|---|
| `immBg` | `#050E1C` | Navy-black background |
| `immSurface` | `#0B1729` | Control bar |
| `immRaised` | `#14233A` | Pressed controls, chips |
| `immBorder` | `#1E2E47` | Dividers |
| `immText` / `immTextSecondary` | `#F2F5F9` / `#9AA6B8` | 17.7:1 / 7.9:1 |
| `detect` | `#3FB2EA` | Detected outline and corner handles (8.1:1) |
| `detectFill` | `rgba(63,178,234,0.16)` | Quad fill |
| `detectWarn` | `#F5B544` | Low-confidence / invalid quad |

### 2.5 Web sidebar (navy)
`sidebarBg #071A35`, `sidebarText #C9D3E1`, `sidebarMuted #8C9BB3`, `sidebarActiveBg #0D2A52`, active label
`#FFFFFF`, 3px active indicator `#1499D5`.

### 2.6 Sync status semantics (shared by both apps)
| State | Icon (Lucide-style) | Colour | Label |
|---|---|---|---|
| Local only (not paired / not uploaded) | `smartphone` | textSecondary | "On this phone" |
| Queued (offline or waiting) | `cloud-off` / `clock` | warning | "Waiting to upload" / "Offline" |
| Uploading / downloading | ring progress | blue | "Uploading 42%" |
| Synced (server-confirmed) | `cloud-check` | success | "Synced" |
| Cloud only (not downloaded) | `cloud` | textSecondary | "In cloud" |
| Failed | `alert-triangle` | danger | "Upload failed · Retry" |
| Conflict | `copy` | warning | "Conflict copy" |

---

## 3. Typography — Inter (bundled; SIL OFL)

| Style | Mobile size/line | Web size/line | Weight | Tracking |
|---|---|---|---|---|
| `display` | 28/34 | 32/40 | 600 | −0.6 |
| `title` | 22/28 | 24/32 | 600 | −0.3 |
| `headline` | 18/24 | 18/26 | 600 | −0.2 |
| `body` | 16/24 | 15/22 | 400 | 0 |
| `bodyStrong` | 16/24 | 15/22 | 500 | 0 |
| `callout` | 14/20 | 14/20 | 400 | 0 |
| `label` | 14/20 | 13/18 | 500 | 0.1 |
| `caption` | 12/16 | 12/16 | 500 | 0.2 |
| `overline` | 11/16 caps | 11/16 caps | 600 | 0.8 |

Tabular figures for sizes, counts, percentages and dates. Mobile honours system font scale; caps are defined in
`src/theme/typography.ts`. Web uses `rem` units, so browser zoom and font settings work.

## 4. Spacing, shape, elevation, motion
- **Spacing:** 4-pt grid `2 4 8 12 16 20 24 32 40 56`. Mobile gutter 20. Web content padding 32 (≥1280px) / 24 / 16.
- **Radius:** `sm 6` (thumbnails, chips), `md 8` (buttons, inputs), `lg 12` (panels), `xl 16` (sheets, dialogs). Deliberately tighter than v1 for a more precise look. No pills except avatars and badges.
- **Elevation:**
  - `e1`: `0 1px 2px rgba(16,24,40,.06)` (selected card)
  - `e2`: `0 8px 24px rgba(16,24,40,.12)` (sheets, menus)
  - `e3`: `0 20px 48px rgba(16,24,40,.18)` (dialogs, dragged page)
- **Motion:** 120 ms press, 200 ms panels, 280 ms screen push, easing `cubic-bezier(.2,0,0,1)`. Upload progress animates to real values only. Everything honours reduce-motion.

## 5. Iconography
A Lucide-style line icon set: 24px grid, **1.75 stroke** on both platforms (web: `lucide-react` with
`strokeWidth={1.75}`; mobile: the existing custom SVG set, extended with `cloud`, `cloud-off`, `cloud-check`,
`smartphone`, `laptop`, `qr-code`, `link`, `refresh`). Touch targets are ≥ 48dp on mobile and ≥ 36px on web, with
visible labels wherever an icon alone would be ambiguous.

## 6. Components

**Shared semantics; web and mobile implementations**

| Component | Spec |
|---|---|
| Button | `primary` (blue), `secondary` (white + borderStrong), `ghost`, `danger`, `immersive`. Heights: mobile 56/48/40, web 40/36/32. A loading state keeps the button's width. |
| IconButton | Mobile 48 target / web 36. `aria-label` / `accessibilityLabel` required. Web shows a tooltip on hover. |
| SyncBadge | Icon + label per §2.6. Compact variant shows the icon only, with a tooltip/label for screen readers. |
| ProgressRing / ProgressBar | Real bytes only. The ring is used in thumbnails, the bar in the upload panel. |
| DocumentTile | Thumbnail on a white mat (A-series aspect), title (2 lines), meta line `PDF · 4 pages · 2.1 MB`, SyncBadge in the corner. |
| DocumentRow (web list view) | Checkbox · thumb 40 · title · type · pages · size · updated · sync · ⋯ menu. 56px rows, sticky header. |
| Banner | Info / warning / danger / success. Soft background + 1px border + icon + text + optional action. |
| Dialog | Only for destructive or irreversible actions (delete forever, revoke device, discard scan). |
| Sheet / Menu | Mobile bottom sheet; web dropdown menu and right-side drawer (document details on narrow widths). |
| Snackbar / Toast | Bottom-centre (mobile), bottom-right (web). Undo where possible. |
| SegmentedControl | Page size, quality, orientation; mobile Documents filter. |
| EmptyState | 48px icon in a 72px sunken circle, title, one-line body, ≤ 1 primary action. |
| PairingCode | QR (≥ 220px, quiet zone 4 modules) + short code in grouped monospace `7KQ4-M2XD` + live countdown + status. |
| Dropzone (web) | Dashed borderStrong on sunken; on drag-over: blue border + blueSoft. Click opens the file dialog. |

---

## 7. Navigation

### 7.1 Android
Bottom navigation (3 destinations) + full-screen stacks on top:

```
Tabs:  Home · Documents · Settings
Stacks over tabs (tab bar hidden):
  Scanner flow: Camera → ImportReview → Crop → Enhance → Pages → PdfPreview → Save → Success
  Document: DocumentDetail → Viewer
  Cloud: Connect (setup / scan QR / enter code) · AddDevice (show QR) · Devices · SyncActivity
```
- The app is **fully usable unpaired**, as a local scanner. Cloud features show a quiet "Connect to your
  workspace" entry in Settings and on the Documents screen, never a blocking wall.
- Android back pops the stack; the Pages hub keeps its discard confirmation (v1 §7).

### 7.2 Web (≥ 1024px: sidebar; 640–1023: collapsible rail; < 640: top bar + drawer)
```
Sidebar (navy):  [SHM logo] My Doc Scanner
                 Home · Library · Recently deleted
                 ─────
                 Devices · Settings
                 (bottom) Storage meter · Sync status
Top bar:         Page title · title search (Library only) · Sync indicator · [Upload] primary
```
Unauthenticated browsers see only **Pair this browser** (and **First-time setup** if the server is not yet bootstrapped).

---

## 8. Screens — Android

### 8.1 Home
```
┌────────────────────────────────┐
│ [SHM mark] My Doc Scanner  (☁✓)│ sync dot: tap → Sync activity
│                                │
│ Recent                  See all│ overline + link
│ ┌──┐ ┌──┐ ┌──┐ →               │ horizontal row of DocumentTiles (5)
│ └──┘ └──┘ └──┘                 │ empty: "Your scans and uploads appear here."
│                                │
│ ⓘ 2 uploads waiting for network│ banner only when relevant
│                                │
│ [▣  Scan document            ] │ primary lg, bottom-anchored (thumb zone)
│ [▤  Import from gallery      ] │ secondary lg
├────────────────────────────────┤
│  ⌂ Home   ▤ Documents   ⚙ Settings │ bottom nav, 64dp + inset
└────────────────────────────────┘
```

### 8.2–8.9 Scanner flow
Camera, ImportReview, Edge detection/Crop, Enhance, Pages, PdfPreview: **layouts as v1 §8.3–8.9**, re-skinned
with the v2 tokens (immersive navy-black, `detect` blue handles 28dp visual / 48dp touch, magnifier loupe).

### 8.10 Save (replaces v1 Export)
- File name field, plus page size, orientation and quality (as v1).
- **Destination** (checkboxes, both allowed):
  - **Save to My Doc Scanner** (default on): kept in the app library and uploaded when online if paired. Caption: "Uploads to your workspace when online" or "Stays on this phone (not connected)".
  - **Also save a copy to a folder…**: Android save dialog (SAF).
- Primary: "Save PDF". The success screen shows the real outcome per destination: "Saved on this phone · Upload queued" → it updates live to "Synced" when the server confirms.

### 8.11 Documents
- Header "Documents" with title search (titles only).
- Segmented filter: **All · On this phone · In cloud**.
- 2-column grid of DocumentTiles (list toggle). Sorting via the ⋯ menu.
- Pull to refresh = sync now.
- Tile tap → DocumentDetail. Long-press → multi-select (share, delete).
- Empty states:
  - **Unpaired:** "Scanned PDFs appear here." Secondary action: "Connect to your workspace".
  - **Cloud empty:** "Files uploaded from your laptop will appear here."

### 8.12 Document detail
- Large first-page preview (tap → pager viewer of the actual PDF/image).
- Title (tap to rename), meta (`PDF · 4 pages · 2.1 MB · Updated 12 Dec, 14:05 · From: Laptop`), SyncBadge with exact state.
- Actions row: **Share** · **Save to folder** · **Download** (cloud-only items) · **Delete**.
- Versions (if > 1): list with date and source device.
- Conflict copies show a warning banner explaining why they exist.

### 8.13 Settings
Groups:
- **Workspace.** Connected: workspace name, "Synced 2 min ago" / "Offline", Sync now, Devices ›, Add a device ›. Not connected: "Connect to your workspace" ›.
- **Sync.** "Upload over mobile data" (on by default; toggle), Sync activity ›.
- **PDF defaults.** Page size, quality, default filter.
- **Storage.** On this phone (size) · Clear temporary files.
- **About.** Version, privacy statement, licences.

### 8.14 Connect (pairing on Android)
Choice screen with three rows:
- **Scan QR code** (primary): opens the camera with a QR frame. On success: "Joining SHM workspace…" → done.
- **Enter pairing code**: server address + 8-char code (auto-grouped `XXXX-XXXX`).
- **Set up a new workspace** (first device only): server address + setup key. It's shown only if the server reports `bootstrapped:false`.

Errors in plain language: expired code, too many attempts (with wait time), server unreachable, not HTTPS.

### 8.15 Add device (show code) — shared with web
QR + short code + 5:00 countdown. Status line "Waiting for the other device…" → "✓ Pixel 8 joined". The
"New code" button appears when the code expires.

### 8.16 Devices
List: icon (phone/laptop), name, "This device" tag, last seen, last synced. Row menu: Rename / Revoke. Revoke →
danger dialog: "Laptop · Chrome will lose access to your documents immediately."

### 8.17 Sync activity
Queue with per-item state, size, progress, last error. Actions: retry, cancel upload (keeps the local file), "Retry all".
Footer: "Last synced 14:05 · Cursor 1 284" (diagnostic, small).

---

## 9. Screens — Web

### 9.1 First-time setup / Pair this browser (unauthenticated)
- Centered 440px panel on canvas with the SHM logo.
- Pair tab: 8-char code input (auto-advance, paste-aware), "Find the code on your phone: Settings → Add a device".
- Setup tab, shown only if not bootstrapped: setup key + browser name.

### 9.2 Home
```
┌ sidebar ┐┌───────────────────────────────────────────────────────────────┐
│ SHM     ││ Home                            ☁ Synced 14:05   [⇪ Upload]  │
│ ▸Home   │├───────────────────────────────────────────────────────────────┤
│ Library ││ ┌ dropzone (sunken, dashed) ─────────────────────────────────┐│
│ Deleted ││ │  ⇪ Drop PDFs or images here, or browse   · PDF JPG PNG WEBP││
│ ─────── ││ └────────────────────────────────────────────────────────────┘│
│ Devices ││ Recent                                              View all →│
│ Settings││ [tile][tile][tile][tile][tile][tile]   (6 most recent, grid)  │
│         ││                                                               │
│ ▓▓▓░ 3.1││ Uploads in progress (only when any)                            │
│ of 20 GB││  invoice-dec.pdf   ███████░░ 72%  4.2 MB/5.8 MB   [Cancel]   │
└─────────┘└───────────────────────────────────────────────────────────────┘
```

### 9.3 Library
- Toolbar: title search · type filter (All / PDFs / Images) · sort (Updated, Name, Size) · grid/list toggle.
- Grid: responsive 2–6 columns of DocumentTiles. List: DocumentRow table with column sorting.
- Multi-select (checkbox / shift-click) → action bar: Download · Delete.
- Keyset "Load more" / infinite scroll.
- Empty: "No documents yet. Upload from this laptop or scan on your phone."

### 9.4 Document view
- Route `/documents/:id`. Left: preview (PDF in the browser's own viewer through an authenticated blob; images
  fit-to-view with zoom). Right 320px details panel (a drawer below 1024px) containing:
  - title (inline rename)
  - type, pages, size, sha-256 (short, with copy), uploaded by device, created/updated
  - versions list
  - Download (primary) · Delete
- A conflict copy shows a warning banner.

### 9.5 Upload panel
- Bottom-right dock (collapsible), listing each file with:
  - a validation result: type or size rejected immediately, with the reason
  - the hashing → uploading % → "Verifying…" → ✓ Synced sequence
  - Retry / Cancel
- Survives navigation. Persisted in IndexedDB, so a reload resumes with "3 uploads will resume". Leaving with uploads in progress triggers the browser's `beforeunload` confirmation.

### 9.6 Recently deleted
Documents deleted in the last 30 days, with Restore and **Delete forever** (dialog).

### 9.7 Devices
Same as mobile §8.16, as a table, plus an "Add a device" button → modal with PairingCode (§8.15).

### 9.8 Settings
- Workspace name.
- Storage meter (used / quota, by type).
- This browser: name, "Sign out this browser" (revokes its own token).
- Privacy statement.
- Version.

---

## 10. States catalogue (additions to v1 §10)
| Context | Empty | Loading | Error | Success |
|---|---|---|---|---|
| Documents / Library | per §8.11 / §9.3 | Tile placeholders at real aspect ratio | "Couldn't load documents · Retry" banner, plus cached list on mobile | — |
| Sync | "Not connected" | "Syncing…" | Offline (warning) / auth revoked (danger, "This device was removed from the workspace") | "Synced 14:05" |
| Pairing | — | "Joining…" | Expired / too many attempts / unreachable / not HTTPS | "Connected to <workspace>" |
| Upload | — | Hashing → % → Verifying | Rejected type/size, checksum mismatch (auto-retry once), quota exceeded | "Synced" only after commit |
| Download | — | % with bytes | "Download failed · Retry" | "Available offline" |

## 11. Accessibility
- WCAG 2.1 AA contrast (tested).
- Focus rings on the web: 2px `blue` + 2px offset.
- Full keyboard support on the web: tile grid arrow keys, Enter opens, Delete key with confirm.
- `aria-live` for upload and sync status.
- Mobile requirements as in v1 §11: 48dp targets, screen-reader-adjustable crop handles, non-gesture reorder.
