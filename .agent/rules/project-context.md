---
description: Core architecture map, file index, and token-saving constraints for the Excel and Image Exporter Chrome Extension (MV3).
---

# Project Context — Excel and Image Exporter (Chrome MV3)

## Token-Saving Rules
- **NEVER read or grep `libs/`** (`aws-sdk.min.js`, `exceljs.min.js`, `jszip.min.js`, `xlsx.full.min.js`) or `package-lock.json`.
- Use the file map below to jump directly to the relevant file instead of scanning the workspace.
- Activate the matching workspace skill in `.agent/skills/` before editing a specific flow.

## Architecture & File Map
- `manifest.json`: MV3 config (`activeTab`, `scripting`, `storage`, `downloads`, `host_permissions: http/https *`).
- `background.js`: Service worker. Handles `redirect`, `saveToken` (`ppmAuthToken`), and disk downloads (`ESS_PING`, `ESS_DOWNLOAD` via `chrome.downloads`).
- `popup.html` / `popup.js`: Loads `scripts/*.js` dynamically, currently **bypasses login** and opens `initFunctionSelection()`.
- `components/*.html`: Popup screen templates (`FunctionSelection`, `ExportScreen`, `CheckGPSScreen`, `UploadScreen`, `CheckScreen`, `LoginScreen`).
- `scripts/export.js`: Injects `ui-component.js` + libs + `startExport()` into active `ess-unilever.com` tab.
- `scripts/checkgps.js`: Injects GPS/Store export into active `ess-unilever.com` tab.
- `scripts/upload.js` & `scripts/check.js`: Local backend (`http://127.0.0.1:5000`) + direct AWS S3 upload flows.
- `scripts/login.js` & `scripts/ppmContentScript.js`: Local login & token capture from `ppm.arthomeapps.link`.
- `module/downloadImages.js`: Primary disk download (`chrome.downloads`) + fallback daily ZIP (`JSZip`, 200MB split).
- `module/exportExcel.js`: `ExportSelectedAlbum` chunks + `fetchStoreData` / `fetchTrackingData`.
- `module/helperFunctions.js`: `readUserExcel` (populates `globalThis.__essStaff`), `exportValidExcel` (`ExcelJS`), `updateStatusPanel`.
- `module/ui-component.js`: Floating `#custom-status-panel` injected into ESS tab.
- Dead/unused files: `module/gpsModule.js` (duplicate of `exportExcel.js`), `content-script.js` (not registered in manifest).

## Hard Constraints
- **Never commit or expose secrets**: AWS/backend config lives in ignored `config.local.js` (see `config.example.js`) or `chrome.storage.local.awsConfig`. Never hardcode keys or JWTs in `scripts/`.
- **MV3 injection caveat**: Files using `export` (`module/*.js`) must be loaded via dynamic `import(chrome.runtime.getURL(...))`, NOT via `chrome.scripting.executeScript({ files: [...] })`.
- **XSS safety**: When updating `#status-content` or popup DOM with external data/errors, prefer `textContent` over `innerHTML`.
