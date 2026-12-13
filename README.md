# SHM My Doc Scanner

A private document scanner by SHM Technologies:
- **Android app:** scan with the camera or import from the gallery, OpenCV edge detection and perspective correction, filters, and on-device PDFs. Works offline.
- **Laptop web app:** upload, browse, preview and download documents.
- **Shared workspace:** a self-hosted Node.js/MySQL backend on Hostinger syncs documents between paired devices.

There are no accounts (devices are paired by QR or code), no OCR, no analytics and no ads.

- Architecture: `docs/ARCHITECTURE.md` · DB: `DATABASE_SCHEMA.md` · API: `API_DOCUMENTATION.md`
- Security: `SECURITY_NOTES.md` · Deployment: `DEPLOYMENT_GUIDE.md`
- Design spec: `docs/DESIGN_SPEC.md`
- Progress: `BUILD_PLAN.md` · Decisions: `TECHNICAL_DECISIONS.md` · Limitations: `KNOWN_LIMITATIONS.md`

## Requirements
- Node ≥ 22.11, Android SDK (platform 37), a JDK supported by Gradle 9.4 (Android Studio's bundled JBR works)
- `android/local.properties` → `sdk.dir=C:/Users/<you>/AppData/Local/Android/Sdk` (forward slashes)

## Run (debug)
```bash
npm install
export JAVA_HOME="/c/Program Files/Android/Android Studio/jbr"   # Git Bash on Windows
npm start                     # Metro
npm run android               # build + install on device/emulator
```

## Checks
```bash
npm run typecheck && npm run lint && npm test
npm run android:build
npm run android:test          # OpenCV + PDF instrumented tests on a connected device/emulator
```
