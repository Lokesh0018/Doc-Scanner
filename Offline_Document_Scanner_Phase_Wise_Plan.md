# Offline Document Scanner --- Phase-wise Product & Development Plan

**Project type:** Personal Android document scanner\
**Primary goal:** Capture documents or import existing photos, detect
document edges, crop and correct perspective, enhance images, combine
pages into a PDF, and save/share the PDF locally.

**Product principle:** Fast, private, offline-first, and deliberately
simple.

------------------------------------------------------------------------

## 1. Product scope

### Included

-   Android application with a polished, responsive mobile interface.
-   Capture documents using the device camera.
-   Import one or multiple images through the Android system photo
    picker.
-   Automatic document boundary detection.
-   Manual four-corner adjustment when automatic detection fails.
-   Perspective correction and rotation.
-   Basic image enhancement filters.
-   Multi-page scan sessions.
-   Reorder, add, duplicate if practical, and remove pages before
    export.
-   PDF preview and generation.
-   Choose a destination using Android's Storage Access Framework.
-   Share the generated PDF through Android's share sheet.
-   Optional local list of previously generated PDFs, without uploading
    them.

### Explicitly excluded

-   Login, registration, accounts, and user profiles.
-   Backend, API server, cloud storage, and synchronization.
-   OCR, text extraction, document-content search, translation, or AI
    summaries.
-   Subscription, payments, advertisements, analytics, and tracking.
-   Social features or collaboration.
-   Editing the original gallery image in place.

### Offline and privacy requirements

-   Core functionality must work in airplane mode after installation.
-   Camera capture, image processing, page management, PDF generation,
    and export must happen on-device.
-   Do not request broad photo-library access when Android Photo Picker
    can satisfy the use case.
-   Request camera permission only when the user opens the camera.
-   Do not add `INTERNET` permission unless a verified dependency
    absolutely requires it; if it does, document why and remove all
    network functionality.
-   Do not log image contents, file paths containing personal
    information, or document names.
-   Keep temporary files in app-private storage and clean them up
    safely.
-   Never overwrite source gallery images.
-   Do not claim that deleting an exported PDF from app history deletes
    the user's separately saved copy.

------------------------------------------------------------------------

## 2. Recommended technology and architecture

### Preferred stack

-   **Platform:** Android first.
-   **Application:** React Native with TypeScript.
-   **Native integration:** Kotlin modules or maintained native packages
    where needed.
-   **Camera:** A maintained camera library such as VisionCamera, after
    verifying compatibility with the selected React Native version and
    Android target.
-   **Gallery import:** Android Photo Picker via a maintained
    image-picker integration or a small native Kotlin bridge.
-   **Image processing:** OpenCV for contour detection, corner ordering,
    perspective transform, rotation, and image enhancement.
-   **PDF generation:** A maintained on-device PDF library or a native
    Android PDF implementation. Validate output fidelity and page
    sizing.
-   **Local preferences:** AsyncStorage or equivalent for small settings
    only.
-   **Optional PDF history:** SQLite only if a persistent in-app history
    is actually required. The app should not duplicate large PDF files
    unnecessarily.

Do not assume package APIs or compatibility. Before implementation,
inspect current package documentation, versions, Android requirements,
and maintenance status. Pin compatible versions and record the
rationale.

### Architecture boundaries

1.  **Presentation layer**
    -   Screens, navigation, reusable components, theme, accessibility,
        loading and error states.
2.  **Application/domain layer**
    -   Scan session, page model, crop state, filter selection, PDF
        export workflow.
3.  **Imaging layer**
    -   Camera input, image decoding, edge detection, manual corner
        editing, perspective transform, enhancement, image resizing.
4.  **Document layer**
    -   Page ordering, page removal/addition, PDF composition, preview
        and export.
5.  **Platform layer**
    -   Permissions, Photo Picker, file destination picker, share sheet,
        lifecycle and temporary-file cleanup.

Keep image-processing and PDF-generation logic out of UI components. Use
typed interfaces and predictable state transitions.

### Suggested data models

``` ts
type ScanPage = {
  id: string;
  sourceUri: string;
  processedUri?: string;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  filter: 'original' | 'enhanced' | 'grayscale' | 'blackWhite';
  corners?: {
    topLeft: { x: number; y: number };
    topRight: { x: number; y: number };
    bottomRight: { x: number; y: number };
    bottomLeft: { x: number; y: number };
  };
  status: 'imported' | 'detected' | 'edited' | 'ready' | 'error';
};

type ScanSession = {
  id: string;
  title: string;
  pages: ScanPage[];
  createdAt: number;
};

type PdfExportOptions = {
  fileName: string;
  pageSize: 'A4' | 'LETTER' | 'ORIGINAL';
  quality: 'high' | 'balanced' | 'small';
  orientation: 'auto' | 'portrait' | 'landscape';
};
```

Treat URIs as platform references, not ordinary filesystem paths. Handle
content URIs and temporary access grants correctly.

------------------------------------------------------------------------

## 3. Screen map and user journeys

### Main navigation

Keep navigation minimal. A simple home screen with two prominent actions
is preferable to a complicated five-tab structure.

1.  **Home**
    -   App name and restrained branding.
    -   Primary "Scan document" action.
    -   Secondary "Import from gallery" action.
    -   Recent locally generated PDFs, if history is implemented.
    -   Clear empty state for first launch.
2.  **Camera scanner**
    -   Live preview.
    -   Document boundary overlay when detection is available.
    -   Capture button, flash toggle, camera switch only if supported
        and useful.
    -   Gallery shortcut.
    -   Clear manual capture fallback.
3.  **Image selection**
    -   Android Photo Picker.
    -   Multi-select support.
    -   Selected-image count and confirmation.
4.  **Crop and adjust**
    -   Large image canvas.
    -   Four draggable corner handles.
    -   Auto-detect action.
    -   Reset and rotate controls.
    -   Apply/continue action.
5.  **Enhancement**
    -   Original, Auto Enhance, Grayscale, Black & White.
    -   Before/after preview.
    -   Filter strength only if it can be implemented reliably.
6.  **Page review**
    -   Page thumbnails and page count.
    -   Reorder pages.
    -   Add page, edit page, remove page.
    -   Clear indication of the export sequence.
7.  **PDF preview and export**
    -   Preview generated pages.
    -   Filename field.
    -   Page size and quality controls.
    -   Save PDF action using Android's document creation/save picker.
    -   Share action after successful generation.
8.  **Optional local PDF history**
    -   Only show PDFs the app can reliably access.
    -   Open, share, or remove an item from the app's history.
    -   Do not imply that removing history deletes a separately saved
        file.

### Primary journey: camera

Home → Scan document → camera permission if needed → capture → detect
edges → crop adjustment → enhancement → page review → PDF preview →
choose save location → export success → share/open.

### Secondary journey: gallery

Home → Import from gallery → select multiple images → validate image
decoding → detect edges per image → review/correct each page → page
review → PDF preview → save.

### Failure journey

If edge detection fails, show the original image with a manual crop
option. Never silently crop to guessed coordinates. If an image cannot
be decoded, explain which item failed and allow the user to skip or
retry it.

------------------------------------------------------------------------

## 4. Detailed phase-wise development plan

## Phase 0 --- Discovery, technical validation and project setup

**Objective:** Remove technical uncertainty before building the complete
UI.

Tasks: - Confirm Android-first scope and minimum supported Android
version. - Inspect available device camera capabilities and supported
image formats. - Verify React Native, camera, Photo Picker, OpenCV and
PDF-library compatibility. - Create the app repository and establish
TypeScript, linting, formatting and build scripts. - Define navigation,
design tokens, folder structure and architecture boundaries. - Create a
small native proof of concept for loading an image into OpenCV and
returning a corrected image. - Create a proof of concept for generating
a multi-page PDF and saving it with the Android document picker. -
Verify operation with no network connection.

Deliverables: - Architecture decision record. - Working Android build. -
Dependency/version list. - OpenCV proof of concept. - PDF export proof
of concept. - Initial UI design system.

Acceptance criteria: - App installs and launches on a real Android
device. - Gallery image can be loaded into the processing layer. - A
sample multi-page PDF can be generated and opened. - Core proof of
concept works offline.

## Phase 1 --- UI foundation and navigation

**Objective:** Build the complete visual shell before connecting complex
imaging behavior.

Tasks: - Implement navigation and screen scaffolding. - Create
typography, spacing, colors, surfaces, elevation and icon rules. - Build
reusable buttons, icon buttons, bottom sheets, dialogs, toolbars, page
thumbnails and empty states. - Implement Home, Camera placeholder, Crop
placeholder, Enhancement, Page Review, PDF Preview and Export result
screens. - Add light theme first; support dark theme only if it can be
implemented consistently. - Add responsive layouts for common Android
screen sizes. - Add accessibility labels, touch targets and system-bar
handling.

Deliverables: - Navigable app with polished screen layouts. - Reusable
component library. - Consistent loading, empty, error and success
states.

Acceptance criteria: - Every main screen can be reached through a
realistic user flow. - No dead-end buttons or decorative controls that
appear functional. - UI remains usable on narrow and large phones. -
Touch targets and text contrast are accessible.

## Phase 2 --- Camera capture and gallery import

**Objective:** Get images into the app reliably.

Tasks: - Integrate camera preview and capture. - Request camera
permission only when camera is first opened. - Implement flash control
where supported. - Handle permission denial and permanent denial with
clear recovery guidance. - Integrate Android Photo Picker for single and
multiple image selection. - Support common image formats returned by
Android. - Normalize image orientation using EXIF metadata. - Decode
large images safely, avoiding full-resolution copies in React Native
memory. - Create a scan session and page records. - Preserve originals;
create separate processed outputs.

Deliverables: - Camera capture workflow. - Multi-image gallery import
workflow. - Session/page state management.

Acceptance criteria: - Capture works on at least two physical Android
devices. - Gallery import works without broad storage permission where
supported. - Portrait and landscape images display with correct
orientation. - Large images do not cause routine crashes or
out-of-memory failures. - Cancelled picker and denied permission states
are handled cleanly.

## Phase 3 --- Document edge detection and crop engine

**Objective:** Deliver accurate, predictable document cropping.

Tasks: - Implement image downscaling for detection while preserving the
original for final processing. - Convert to suitable color/gray
representations. - Apply noise reduction and edge detection. - Find
contours and rank plausible four-corner document candidates. - Validate
quadrilateral geometry, corner order, area, convexity and image
bounds. - Draw a detection overlay on the preview. - Implement manual
draggable four-corner adjustment. - Add reset and re-run detection. -
Apply perspective transformation using OpenCV. - Support rotation and
prevent invalid or crossed corner configurations. - Provide a manual
crop fallback whenever detection confidence is low. - Keep coordinates
mapped correctly between preview dimensions and source-image dimensions.

Deliverables: - Automatic edge detection. - Manual crop editor. -
Perspective-corrected output image.

Acceptance criteria: - Works on common paper documents under reasonable
lighting. - Does not silently accept obviously incorrect boundaries. -
Manual crop is always available. - Perspective correction produces a
rectangular output without unintended clipping. - Test cases include
white paper on a light background, dark documents, shadows, angled
captures, receipts, multi-page documents and low-light images.

## Phase 4 --- Image enhancement and page editing

**Objective:** Make scanned pages readable and consistent.

Tasks: - Implement Original, Auto Enhance, Grayscale and Black & White
modes. - Tune brightness, contrast, thresholding and denoising
conservatively. - Ensure filters are non-destructive: retain the
original source and allow switching filters. - Implement rotation and
reset. - Add page-level edit and re-edit flows. - Display progress for
expensive processing operations. - Handle cancellation and processing
errors.

Deliverables: - Image filter pipeline. - Page editor. - Stable
processed-image output.

Acceptance criteria: - Switching filters does not repeatedly degrade
image quality. - Original image can be restored. - Text and fine lines
remain legible after enhancement. - Processing does not freeze the UI.

## Phase 5 --- Multi-page scan session and PDF composition

**Objective:** Turn multiple pages into one correctly ordered PDF.

Tasks: - Add, remove and reorder pages. - Show page thumbnails and page
count. - Allow a page to be edited again. - Define A4, Letter and
Original page sizing. - Define automatic, portrait and landscape
orientation. - Fit images without stretching. - Add balanced/high/small
output quality options. - Generate PDFs incrementally or with bounded
memory usage. - Handle empty sessions, invalid pages and duplicate page
references. - Add PDF preview before export.

Deliverables: - Multi-page page manager. - PDF composition engine. - PDF
preview.

Acceptance criteria: - Page order in the PDF exactly matches the review
screen. - No unexpected stretching or clipping. - A multi-page PDF opens
in common Android PDF viewers. - Large sessions do not require all
full-resolution page images to remain in memory simultaneously.

## Phase 6 --- Save, download and share

**Objective:** Export files to a user-selected destination.

Tasks: - Use Android Storage Access Framework / document creation flow
to let the user choose the destination and filename. - Use a `.pdf`
extension and handle filename conflicts. - Report progress and export
failures clearly. - Confirm success only after the file is fully written
and closed. - Integrate Android share sheet using a content URI and
appropriate read permission. - Allow opening the saved PDF with a
compatible viewer. - Clean up temporary files after success or
cancellation. - Do not use broad storage permissions as a shortcut.

Deliverables: - Save PDF workflow. - Share PDF workflow. - Open PDF
workflow. - Export result screen.

Acceptance criteria: - User can select a destination folder. - Exported
PDF is accessible outside the app. - Sharing works with common Android
targets. - Cancelling the save flow does not show false success. - No
partial or corrupt PDF is left behind after failure.

## Phase 7 --- Optional local history and preferences

**Objective:** Add only useful local convenience features.

Tasks: - Decide whether recent PDF history is necessary; omit it if it
adds unnecessary complexity. - If implemented, store metadata and URI
references rather than duplicate PDF files. - Add preferences for
default page size, export quality and default filter. - Handle revoked
URI permissions and missing files gracefully. - Provide clear
history-removal behavior.

Deliverables: - Optional local PDF history. - Minimal settings screen.

Acceptance criteria: - No account or cloud dependency. - Missing or
inaccessible files show a useful error. - Preferences persist locally. -
History does not misrepresent file ownership or deletion.

## Phase 8 --- Quality, security, performance and release

**Objective:** Make the application dependable on real devices.

Tasks: - Test on low-, mid- and high-range Android devices. - Test
Android permission denial, cancellation, app backgrounding and process
recreation. - Test camera interruption by calls or other apps. - Test
malformed, huge, rotated and unsupported images. - Test PDFs with one
page and many pages. - Measure memory use, processing time and output
size. - Verify no network requests are made by the application. -
Inspect merged Android manifest and remove unnecessary permissions. -
Verify temporary file cleanup. - Add crash-safe error handling without
logging document contents. - Produce release build and test
installation/update behavior.

Deliverables: - Test report. - Release APK/AAB. - Build and installation
instructions. - Known limitations document.

Acceptance criteria: - Core workflows pass on physical devices. - No
OCR, login, backend, cloud or tracking functionality exists. - Offline
workflow works from capture/import through PDF export. - No source
gallery image is modified. - No critical crash or corrupted-PDF issue
remains.

------------------------------------------------------------------------

## 5. UI/UX design direction

### Visual concept

Design a premium, minimal utility application. It should feel like a
carefully designed native productivity tool rather than a generic
template.

Recommended direction: - Warm off-white or very light neutral
background. - Deep charcoal text. - One restrained accent color such as
indigo or blue. - Clear hierarchy and generous spacing. - Subtle borders
and restrained shadows. - Rounded surfaces, but avoid excessive
pill-shaped controls. - Strong, legible typography. - Simple line icons
with consistent stroke weight. - Large, clear primary scan action. -
Camera screen should use a dark immersive surface for visibility. - Crop
screen should prioritize the document image, not decorative UI.

### Home screen priorities

1.  App identity and a small settings entry.
2.  Prominent "Scan document" action.
3.  Secondary "Import from gallery" action.
4.  Recent PDFs only if local history is implemented.
5.  Helpful empty state on first launch.

### Interaction requirements

-   Make the primary scan action reachable with one hand.
-   Show visible feedback during detection and PDF generation.
-   Use bottom sheets for compact options where appropriate.
-   Provide undo/reset for destructive-looking edits.
-   Avoid excessive animations; keep transitions short and purposeful.
-   Respect Android back navigation and system gestures.
-   Never use a fixed-duration fake loading screen.

### Avoid

-   Dashboard clutter.
-   Excessive cards and gradients.
-   Large decorative illustrations that push the scan action below the
    fold.
-   Too many bottom navigation destinations.
-   Tiny crop handles.
-   Unclear icon-only actions.
-   Fake AI features, OCR labels or cloud indicators.
-   Ads, upsells and login prompts.

------------------------------------------------------------------------

## 6. Test strategy

### Functional test matrix

-   Camera permission granted, denied and permanently denied.
-   Photo Picker cancelled, one image selected and multiple images
    selected.
-   EXIF orientation variations.
-   Automatic edge detection success and failure.
-   Manual corner movement and perspective correction.
-   Every filter and reset behavior.
-   Page add, delete, reorder and edit.
-   PDF page sizes and orientations.
-   Export cancellation, filename conflict and storage-provider failure.
-   Share and open with installed PDF viewers.
-   App background/foreground during processing.

### Image quality test set

Use representative test images: - A4 paper on a dark surface. - White
paper on a white table. - Receipts and narrow documents. -
Identity-card-sized documents. - Documents photographed at an angle. -
Folded or curled paper. - Shadows, glare and low light. - Handwritten
notes and printed text. - Multiple documents in one frame.

### Performance expectations

Set measurable targets after profiling on representative devices.
Initial engineering targets: - UI remains responsive during
processing. - Detection preview should feel near-instant on ordinary
images; use downscaled previews. - Large image processing should be
bounded and cancellable. - PDF generation should not load every
full-size page into memory at once. - No arbitrary file-size limit
without a clear user-facing explanation.

------------------------------------------------------------------------

## 7. Definition of done

The application is complete when a user can:

1.  Open the app without creating an account.
2.  Capture a document or select several existing gallery images.
3.  Automatically detect and correct document edges.
4.  Manually adjust corners when detection is inaccurate.
5.  Rotate and enhance each page.
6.  Reorder, add or remove pages.
7.  Preview the resulting PDF.
8.  Choose a filename and destination.
9.  Save and open the PDF outside the app.
10. Share the PDF through Android's share interface.
11. Complete the entire workflow without an internet connection.

No OCR, login, backend, cloud, analytics, advertisements or payment
functionality should be added.

------------------------------------------------------------------------

## 8. Instructions for AI-assisted implementation

-   Read this entire plan before changing or creating files.
-   Work phase by phase. Do not skip ahead or implement every phase in
    one uncontrolled code dump.
-   Before each phase, list the files to create/change and the technical
    approach.
-   Inspect the existing repository before modifying it. Do not
    overwrite working code blindly.
-   Implement real functionality; do not leave mock buttons, fake
    progress, placeholder processing or simulated PDF exports.
-   After each phase, run type checks, linting, Android builds and
    relevant tests.
-   Fix errors before proceeding.
-   Keep a `BUILD_PLAN.md` checklist and update it as phases are
    completed.
-   Keep a `TECHNICAL_DECISIONS.md` file documenting dependency choices,
    compatibility and trade-offs.
-   Keep a `KNOWN_LIMITATIONS.md` file for limitations that cannot be
    solved reliably.
-   Do not claim a phase is complete unless its acceptance criteria have
    been tested.
-   Prefer stable, maintained dependencies and small native modules over
    fragile workarounds.
-   Do not add features outside the defined scope without explicit
    approval.
