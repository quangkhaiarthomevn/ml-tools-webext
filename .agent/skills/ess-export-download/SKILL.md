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
6. `downloadImages()` deduplicates `imageList` and pings `background.js` (`ESS_PING`):
   - **Primary (2–3 GB safe)**: Auto-resumes via `localStorage` daily checkpoints (`__ess_dl_done_v1_<day>`, 7-day TTL), pre-probes URL variant once, refreshes token from `sessionStorage` on repeated failures, runs **Pass 1** (4 workers, exponential backoff) + **Pass 2 retry** (2 workers) via `ESS_DOWNLOAD`. `background.js` validates `fileSize >= 128` and non-text/html MIME (auto-deletes corrupt files for retry) and erases completed entries from Chrome download history.
   - **Fallback**: Only enters daily ZIP fallback (80 MB part split) when `chrome.downloads` is unavailable or `leftover <= 500`; otherwise exports `Failed_Images_<timestamp>.txt` so user can re-run and resume without OOM.
   - **Controls**: `#custom-status-panel` exposes Pause/Resume/Stop via `globalThis.__essControl` (`{ paused, cancelled }`) and in-place progress bar updates (`updateStatusPanel(msg, { progress: true, pct })`).

## Detailed API Reference
Read [ess-api-contract.md](./references/ess-api-contract.md) only when changing ESS request payloads, headers, filename parsing, or role mapping.

## Known Pitfalls & Verification
- **Service Worker sleep**: `background.js` holds `essWaiters`/`essFinished` in memory Maps; long downloads (>30s idle) or unrelated Chrome downloads can leak or timeout (120s).
- **Staff ID collision**: Matching by `"#" + parseInt(pp[1], 10)` collides if two prefixes share trailing digits.
- **Date boundary**: `toIso(d)` uses `new Date(d + "T00:00:00").toISOString()` for both `fromDate` and `toDate`.
- **Popup button state**: `downloadValidImagesBtn` is disabled on click and never re-enabled after injection.
- **Verification**: Reload extension at `chrome://extensions`, open logged-in `https://ess-unilever.com/`, run Export with a 1-day range, check `#custom-status-panel`, `Downloads/ESS_Images/<date>/`, and `Valid Images.xlsx`.
