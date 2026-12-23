---
name: ess-export-download
description: >-
  Use this skill when modifying, debugging, or extending the ESS Unilever image
  and Excel export flow (SearchQuery pagination, Excel ESS CODE filtering,
  Valid Images.xlsx generation, chrome.downloads disk saving, or JSZip fallback).
---

# ESS Export & Image Download Flow

## Key Files
- `scripts/export.js`: Popup handler + injected `startExport()` and `exportValidImages()`.
- `module/helperFunctions.js`: `readUserExcel()`, `exportValidExcel()`, `base64ToFile()`, `updateStatusPanel()`.
- `module/downloadImages.js`: `downloadToDisk()` (primary) + `downloadImages()` ZIP fallback.
- `module/exportExcel.js`: `fetchExcelChunks()`, `exportToExcel()`, `fetchExportedExcel()`.
- `background.js`: `ESS_PING` and `ESS_DOWNLOAD` message handlers using `chrome.downloads`.
- `components/ExportScreen.html`: Popup UI (note: `exportExcelBtn` and `exportImagesBtn` are hidden via `.none`; only `downloadValidImagesBtn` is wired).

## Execution Pipeline
1. Popup reads user Excel as DataURL (`selectedFileBase64`), injects `#chrome-extension-ui`, `module/ui-component.js`, libs (`xlsx`, `jszip`, `aws-sdk`, `exceljs`), then runs `startExport()` in the active ESS tab.
2. `startExport()` reads `sessionStorage.web_authnResult.access_token` and resolves `userName` (authData -> JWT claims -> `localStorage.__essUserName` -> `prompt()`).
3. Paginates `POST AlbumMngt/SearchQuery/` (`pageSize=48`, falls back to `8` on attempt 3, 3 retries on 5xx/empty body).
4. `readUserExcel()` builds `globalThis.__essStaff` keyed by full `ESS CODE` and `"#" + lastNumber`.
5. `exportValidImages()` filters `allItems` directly (because ESS `ExportSelectedAlbum` returns empty Excel), writes `Valid Images.xlsx` via `ExcelJS`, then calls `downloadImages()`.
6. `downloadImages()` deduplicates `imageList`:
   - **Primary (v2.1.0 — File System Access API, 0 Chrome lag)**: Prompts user once via `#status-action-bar` (`showDirectoryPicker`) to pick any target folder, streams validated images (magic-byte + `>=128B`) directly into `<folder>/<YYYY-MM-DD>/`, resumes directly by checking existing files on disk, runs Pass 1 (2/4/6 workers per `speedMode`) + Pass 2 retry (2 workers), and writes `Failed_Images_*.txt` into the chosen folder if needed.
   - **Secondary (Chrome Downloads fallback)**: Calls `ESS_SET_DOWNLOAD_UI` (`downloads.ui` permission) to disable Chrome's Download Bubble during transfer, auto-resumes via `localStorage` daily checkpoints, validates `fileSize >= 128` + non-text/html MIME in `background.js`, and erases completed history entries.
   - **Tertiary (ZIP fallback)**: Only enters daily ZIP fallback (80 MB part split) when `chrome.downloads` is unavailable or `leftover <= 500`.
   - **Controls**: `#custom-status-panel` exposes Pause/Resume/Stop via `globalThis.__essControl` (`{ paused, cancelled }`) and live `%` + speed + ETA updates.

## Detailed API Reference
Read [ess-api-contract.md](./references/ess-api-contract.md) only when changing ESS request payloads, headers, filename parsing, or role mapping.

## Known Pitfalls & Verification
- **Service Worker sleep**: `background.js` holds `essWaiters`/`essFinished` in memory Maps; long downloads (>30s idle) or unrelated Chrome downloads can leak or timeout (120s).
- **Staff ID collision**: Matching by `"#" + parseInt(pp[1], 10)` collides if two prefixes share trailing digits.
- **Date boundary**: `toIso(d)` uses `new Date(d + "T00:00:00").toISOString()` for both `fromDate` and `toDate`.
- **Popup button state**: `downloadValidImagesBtn` is disabled on click and never re-enabled after injection.
- **Verification**: Reload extension at `chrome://extensions`, open logged-in `https://ess-unilever.com/`, run Export with a 1-day range, check `#custom-status-panel`, `Downloads/ESS_Images/<date>/`, and `Valid Images.xlsx`.
